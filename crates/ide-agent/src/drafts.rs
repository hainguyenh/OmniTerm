//! What the New Task page knows before a task exists: the commands, models and efforts of
//! exactly the account and folder a new task would use.

use super::{
    AgentCapabilities, AgentCommand, AgentManager, AgentProbe, Shared, blocking, chat_profiles, config, native,
    provider,
};
use ide_core::{IdeError, IdeResult};
use serde_json::json;
use std::collections::{BTreeMap, HashMap};
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::Arc;
use tokio::sync::OnceCell;

pub(crate) type Discovery = Pin<Box<dyn Future<Output = Result<native::claude::Discovered, String>> + Send>>;
/// [`native::claude::discover`], replaced in tests so that no CLI starts.
pub(crate) type Discoverer = Arc<dyn Fn(provider::ProviderSpec, PathBuf) -> Discovery + Send + Sync>;

pub(crate) fn cli_discoverer() -> Discoverer {
    Arc::new(|spec, cwd| Box::pin(native::claude::discover(spec, cwd)))
}

/// Whom a draft asks, and where.
#[derive(Clone, PartialEq, Eq, Hash)]
pub(crate) struct Route {
    pub(crate) provider: String,
    /// A named profile's directory binding; `None` is the default account.
    pub(crate) binding: Option<String>,
    pub(crate) folder: PathBuf,
}

/// Successful answers only, kept in memory: what one route answered never serves another.
pub(crate) type Drafts = HashMap<Route, Arc<OnceCell<native::claude::Discovered>>>;

impl Route {
    fn new(provider: &str, binding: Option<&str>, folder: PathBuf) -> Self {
        Self { provider: provider.to_owned(), binding: binding.map(str::to_owned), folder }
    }
}

impl Shared {
    pub(crate) fn discover(&self, spec: provider::ProviderSpec, cwd: PathBuf) -> Discovery {
        let discoverer = self.discoverer.read().clone();
        discoverer(spec, cwd)
    }

    /// Asks once per route; a lookup running for the same route is shared.
    async fn discover_route(
        &self,
        spec: provider::ProviderSpec,
        route: Route,
    ) -> Result<native::claude::Discovered, String> {
        let cwd = route.folder.clone();
        let cell = self.drafts.lock().entry(route).or_default().clone();
        cell.get_or_try_init(|| self.discover(spec, cwd)).await.cloned()
    }
}

/// Each model's thinking-level options, as discovery reports them.
pub(crate) fn levels_of(
    efforts: Vec<(String, Option<serde_json::Value>)>,
) -> Vec<(String, Vec<super::AgentConfigOption>)> {
    efforts
        .into_iter()
        .map(|(model, o)| (model, o.map(|o| config::options_of(&json!({ "configOptions": [o] }))).unwrap_or_default()))
        .collect()
}

/// The choices a new chat starts from. Nothing is selected: an unset model stays the agent's
/// default, and efforts are offered per model.
fn fill_draft(probe: &mut AgentProbe, found: native::claude::Discovered) {
    let mut options = config::options_of(&json!({ "configOptions": found.options }));
    options.retain(|o| o.category.as_deref() != Some("thought_level"));
    for option in &mut options {
        option.current = None;
    }
    probe.draft_config = options;
    probe.draft_thought_levels = levels_of(found.efforts).into_iter().collect::<BTreeMap<_, _>>();
}

impl AgentManager {
    /// The spec a new task of the named profile would launch with, verified the same way.
    async fn profile_spec(
        &self,
        provider: &str,
        profile_id: &str,
        binding_key: Option<&str>,
    ) -> IdeResult<provider::ProviderSpec> {
        let mut spec =
            self.shared.spec(provider).ok_or_else(|| IdeError::invalid(format!("unknown agent {provider}")))?;
        let home = self.shared.paths.home_dir.clone();
        let (id, key) = (profile_id.to_owned(), binding_key.map(str::to_owned));
        blocking(move || {
            let overridden = chat_profiles::has_account_override(&spec, true);
            let (_, _, env) = chat_profiles::bind(&spec, home.as_deref(), Some(&id), key.as_deref(), overridden)?;
            chat_profiles::apply(&mut spec, home.as_deref(), &id, key.as_deref(), &env, overridden)
                .map_err(IdeError::invalid)?;
            Ok(spec)
        })
        .await
    }

    /// The slash commands to complete before a task exists: those of the folder `root` (the
    /// window's without one) and, with `profile_id`, of that profile alone. The caller
    /// validates `root`.
    pub async fn draft_commands(
        &self,
        provider: &str,
        root: Option<&Path>,
        profile_id: Option<&str>,
        binding_key: Option<&str>,
    ) -> IdeResult<Vec<AgentCommand>> {
        let root = root.unwrap_or(&self.shared.paths.project_root).to_path_buf();
        let (offered, user_dir) = if let Some(id) = profile_id {
            let spec = self.profile_spec(provider, id, binding_key).await?;
            let user_dir =
                spec.env.iter().find(|(key, _)| key == "CLAUDE_CONFIG_DIR").map(|(_, dir)| PathBuf::from(dir));
            let route = Route::new(provider, binding_key, root.clone());
            // The disk still answers when the CLI does not.
            let found = self.shared.discover_route(spec, route).await.ok();
            (found.map(|f| f.commands), user_dir)
        } else if root == self.shared.paths.project_root {
            return self.commands(provider, None).await;
        } else {
            let user_dir = self.shared.paths.home_dir.as_ref().map(|home| home.join(".claude"));
            match self.shared.spec(provider) {
                Some(spec) if spec.driver == provider::Driver::Claude => {
                    let found = self.shared.discover_route(spec, Route::new(provider, None, root.clone())).await.ok();
                    (found.map(|f| f.commands), user_dir)
                }
                // The adapter's cache is by folder: the window's would list the window's skills.
                _ if provider == "claude-acp" => (None, user_dir),
                _ => return self.commands(provider, None).await,
            }
        };
        let offered = offered
            .map(|commands| config::commands_of(&json!({ "availableCommands": commands }), provider))
            .unwrap_or_default();
        self.with_local_commands(provider, offered, root, user_dir).await
    }

    /// [`AgentManager::probe`] for a named profile: what that profile itself reports.
    pub async fn probe_profile(
        &self,
        provider: &str,
        refresh: bool,
        profile_id: &str,
        binding_key: Option<&str>,
    ) -> IdeResult<AgentProbe> {
        let spec = self.profile_spec(provider, profile_id, binding_key).await?;
        let route = Route::new(provider, binding_key, self.shared.paths.project_root.clone());
        if refresh {
            self.shared.drafts.lock().remove(&route);
        }
        let mut probe = AgentProbe {
            provider: spec.id.clone(),
            name: Some(spec.name.clone()),
            version: None,
            protocol: "native".into(),
            capabilities: AgentCapabilities::default(),
            auth_methods: Vec::new(),
            draft_config: Vec::new(),
            draft_thought_levels: BTreeMap::new(),
            // It says nothing about the default account.
            default_profile_verified: false,
            error: None,
        };
        match self.shared.discover_route(spec, route).await {
            Ok(found) => fill_draft(&mut probe, found),
            Err(e) => probe.error = Some(e),
        }
        Ok(probe)
    }

    /// Fills the default account's probe; a failed lookup leaves it empty, to be asked again.
    pub(super) async fn fill_default_draft(&self, spec: provider::ProviderSpec, refresh: bool, probe: &mut AgentProbe) {
        let route = Route::new(&spec.id, None, self.shared.paths.project_root.clone());
        if refresh {
            self.shared.drafts.lock().remove(&route);
        }
        if let Ok(found) = self.shared.discover_route(spec, route).await {
            fill_draft(probe, found);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::FakeAgent;
    use crate::{AgentConfigOption, AgentPaths, Connector, chat_profiles, provider::builtin_spec};
    use ide_jsonrpc::{Framing, Peer};
    use parking_lot::Mutex;
    use serde_json::json;
    use std::fs;

    /// The configuration folder a discovery ran under (`default` without one) and its folder.
    type Launches = Arc<Mutex<Vec<(String, PathBuf)>>>;

    struct Fixture {
        _root: tempfile::TempDir,
        home: PathBuf,
        project: PathBuf,
        member: PathBuf,
        mgr: AgentManager,
        launches: Launches,
        /// When set, every discovery fails with this.
        failure: Arc<Mutex<Option<String>>>,
    }

    fn skill(claude: &Path, name: &str) {
        let dir = claude.join("skills").join(name);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("SKILL.md"), format!("---\nname: {name}\ndescription: {name}\n---\n")).unwrap();
    }

    /// What one account's CLI would report: its commands and models carry the folder's name.
    fn discovered(account: &str) -> native::claude::Discovered {
        let model = format!("model-{account}");
        let effort = json!({ "id": "effort", "name": "Effort", "category": "thought_level", "type": "select",
            "currentValue": "default", "options": [{ "value": "default" }, { "value": "high" }] });
        native::claude::Discovered {
            commands: vec![json!({ "name": format!("cli-{account}"), "description": "from the CLI" })],
            options: json!([
                { "id": "mode", "name": "Mode", "category": "mode", "type": "select", "currentValue": "default",
                  "options": [{ "value": "default" }, { "value": "auto" }] },
                { "id": "model", "name": "Model", "category": "model", "type": "select", "currentValue": model,
                  "options": [{ "value": model }] },
                effort.clone(),
            ]),
            efforts: vec![(model, Some(effort))],
        }
    }

    fn fixture() -> Fixture {
        let root = tempfile::tempdir().unwrap();
        let home = dunce::canonicalize(root.path()).unwrap();
        let (project, member) = (home.join("work/project"), home.join("work/member"));
        fs::create_dir_all(&project).unwrap();
        fs::create_dir_all(&member).unwrap();
        skill(&project.join(".claude"), "window-skill");
        skill(&member.join(".claude"), "member-skill");
        skill(&home.join(".claude"), "default-personal");
        skill(&home.join(".claude-fixture_a"), "personal-a");
        skill(&home.join(".claude-fixture_b"), "personal-b");
        let agent = Arc::new(FakeAgent::default());
        let connector: Connector = Arc::new(move |_, _, client, _, _| {
            let (a, b) = tokio::io::duplex(1 << 20);
            let (ar, aw) = tokio::io::split(a);
            let (br, bw) = tokio::io::split(b);
            agent.servers.lock().push(Peer::connect_framed(br, bw, agent.clone(), Framing::Lines));
            Ok(Peer::connect_framed(ar, aw, client, Framing::Lines))
        });
        let mgr = AgentManager::with_connector(
            AgentPaths {
                project_root: project.clone(),
                store_dir: home.join("tasks"),
                worktrees_dir: home.join("worktrees"),
                models_file: home.join("models.json"),
                custom_agents_dir: None,
                home_dir: Some(home.clone()),
            },
            tokio::runtime::Handle::current(),
            connector,
        );
        let launches: Launches = Arc::default();
        let failure: Arc<Mutex<Option<String>>> = Arc::default();
        let (seen, fails) = (launches.clone(), failure.clone());
        *mgr.shared.discoverer.write() = Arc::new(move |spec, cwd| {
            let account = spec
                .env
                .iter()
                .find(|(key, _)| key == "CLAUDE_CONFIG_DIR")
                .and_then(|(_, dir)| Path::new(dir).file_name()?.to_str())
                .map_or_else(|| "default".to_owned(), |name| name.trim_start_matches(".claude-").to_owned());
            // A named profile always launches under its verified directory binding.
            assert_eq!(account != "default", spec.profile_launch_binding.is_some());
            seen.lock().push((account.clone(), cwd));
            let failure = fails.lock().clone();
            Box::pin(async move { failure.map_or_else(|| Ok(discovered(&account)), Err) })
        });
        Fixture { _root: root, home, project, member, mgr, launches, failure }
    }

    impl Fixture {
        /// `(profile id, binding key)` of the fixture profile `name`.
        fn profile(&self, name: &str) -> (String, String) {
            let id = format!("claude-{name}");
            let profile = self.mgr.chat_profiles().into_iter().find(|p| p.profile_id == id).expect("fixture profile");
            (profile.profile_id, profile.profile_binding_key)
        }

        async fn names(&self, provider: &str, root: &Path, profile: Option<&(String, String)>) -> Vec<String> {
            let (id, key) = (profile.map(|p| p.0.as_str()), profile.map(|p| p.1.as_str()));
            let commands = self.mgr.draft_commands(provider, Some(root), id, key).await.unwrap();
            let mut names: Vec<_> = commands.into_iter().map(|c| c.name).collect();
            names.sort();
            names
        }

        /// The window root's cache, as a session of the default account left it.
        fn remember(&self, provider: &str, name: &str) {
            let command = AgentCommand {
                name: name.into(),
                description: String::new(),
                hint: None,
                source: crate::AgentCommandSource::Command,
            };
            self.mgr.shared.remember(provider, None, Some(&[command]), None);
        }
    }

    fn values(options: &[AgentConfigOption], category: &str) -> Vec<String> {
        options
            .iter()
            .filter(|o| o.category.as_deref() == Some(category))
            .flat_map(|o| o.values.iter().map(|v| v.value.clone()))
            .collect()
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_named_profile_lists_its_own_and_project_commands_never_anothers() {
        let f = fixture();
        f.remember("claude", "cached-default");
        let (a, b) = (f.profile("fixture_a"), f.profile("fixture_b"));
        assert_eq!(f.names("claude", &f.project, Some(&a)).await, ["cli-fixture_a", "personal-a", "window-skill"]);
        assert_eq!(f.names("claude", &f.project, Some(&b)).await, ["cli-fixture_b", "personal-b", "window-skill"]);
        assert_eq!(f.names("claude", &f.member, Some(&a)).await, ["cli-fixture_a", "member-skill", "personal-a"]);
        assert_eq!(f.names("claude", &f.project, Some(&a)).await, ["cli-fixture_a", "personal-a", "window-skill"]);
        assert_eq!(
            *f.launches.lock(),
            [
                ("fixture_a".to_owned(), f.project.clone()),
                ("fixture_b".to_owned(), f.project.clone()),
                ("fixture_a".to_owned(), f.member.clone()),
            ],
            "each account and folder is asked once"
        );
        assert!(!fs::read_to_string(f.home.join("models.json")).unwrap().contains("fixture_a"));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_stale_or_unknown_profile_is_refused_before_anything_starts() {
        let f = fixture();
        let (id, key) = f.profile("fixture_a");
        for (id, key) in [(id.as_str(), Some("v1:stale")), (id.as_str(), None), ("claude-missing", Some(key.as_str()))]
        {
            assert!(f.mgr.draft_commands("claude", Some(&f.project), Some(id), key).await.is_err());
            assert!(f.mgr.probe_profile("claude", false, id, key).await.is_err());
        }
        assert!(f.mgr.draft_commands("codex", Some(&f.project), Some(&id), Some(&key)).await.is_err());
        // A profile removed after it was asked once is not served from that answer.
        f.mgr.draft_commands("claude", Some(&f.project), Some(&id), Some(&key)).await.unwrap();
        fs::remove_dir_all(f.home.join(".claude-fixture_a")).unwrap();
        assert!(f.mgr.draft_commands("claude", Some(&f.project), Some(&id), Some(&key)).await.is_err());
        assert_eq!(f.launches.lock().len(), 1);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_member_folder_lists_its_own_commands_and_codex_keeps_its_cache() {
        let f = fixture();
        f.remember("claude", "cached-window");
        f.remember("codex", "cached-codex");
        assert_eq!(f.names("claude", &f.member, None).await, ["cli-default", "default-personal", "member-skill"]);
        assert_eq!(*f.launches.lock(), [("default".to_owned(), f.member.clone())]);
        assert_eq!(f.names("claude", &f.project, None).await.iter().filter(|n| *n == "cached-window").count(), 1);
        assert_eq!(f.names("codex", &f.member, None).await, ["cached-codex", "compact"]);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_claude_probe_offers_the_models_and_efforts_of_exactly_its_account() {
        let f = fixture();
        let (a, b) = (f.profile("fixture_a"), f.profile("fixture_b"));
        for (profile, account) in [(&a, "fixture_a"), (&b, "fixture_b"), (&a, "fixture_a")] {
            let probe = f.mgr.probe_profile("claude", false, &profile.0, Some(&profile.1)).await.unwrap();
            let model = format!("model-{account}");
            assert_eq!(values(&probe.draft_config, "model"), [model.as_str()]);
            assert_eq!(values(&probe.draft_config, "mode"), ["default", "auto"]);
            assert_eq!(values(&probe.draft_config, "thought_level"), Vec::<String>::new());
            assert!(probe.draft_config.iter().all(|o| o.current.is_none()), "a draft has chosen nothing");
            assert_eq!(probe.draft_thought_levels.keys().collect::<Vec<_>>(), [&model]);
            assert_eq!(values(&probe.draft_thought_levels[&model], "thought_level"), ["default", "high"]);
            assert!(!probe.default_profile_verified);
            assert_eq!(probe.error, None);
        }
        assert_eq!(f.launches.lock().len(), 2);
        f.mgr.probe_profile("claude", true, &a.0, Some(&a.1)).await.unwrap();
        assert_eq!(f.launches.lock().len(), 3, "refresh asks again");
        f.mgr.reload_providers();
        f.mgr.probe_profile("claude", false, &a.0, Some(&a.1)).await.unwrap();
        assert_eq!(f.launches.lock().len(), 4, "reloaded agents forget what was offered");

        if !chat_profiles::still_default(&builtin_spec("claude").unwrap()) {
            return; // An inherited account override makes the default configuration unverifiable.
        }
        let probe = f.mgr.probe("claude", false).await.unwrap();
        assert!(probe.default_profile_verified);
        assert_eq!(values(&probe.draft_config, "model"), ["model-default"]);
        assert!(probe.draft_config.iter().all(|o| o.current.is_none()));
        assert_eq!(probe.draft_thought_levels.keys().collect::<Vec<_>>(), ["model-default"]);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn listing_agents_keeps_the_answers_of_those_that_did_not_change() {
        let f = fixture();
        let profile = f.profile("fixture_a");
        f.names("claude", &f.project, Some(&profile)).await;
        // The UI lists the agents on every window focus.
        f.mgr.providers();
        f.names("claude", &f.project, Some(&profile)).await;
        assert_eq!(f.launches.lock().len(), 1);
        // This listing finds `claude` changed since the last one.
        let claude = |p: &&mut provider::ProviderSpec| p.id == "claude";
        f.mgr.shared.providers.write().iter_mut().find(claude).unwrap().args.push("--fixture".into());
        f.mgr.providers();
        f.names("claude", &f.project, Some(&profile)).await;
        assert_eq!(f.launches.lock().len(), 2);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_failed_discovery_is_reported_and_asked_again() {
        let f = fixture();
        let (id, key) = f.profile("fixture_a");
        *f.failure.lock() = Some("fixture failure".into());
        let probe = f.mgr.probe_profile("claude", false, &id, Some(&key)).await.unwrap();
        assert_eq!(probe.error.as_deref(), Some("fixture failure"));
        assert!(probe.draft_config.is_empty());
        // The disk still answers when the CLI does not.
        let profile = (id.clone(), key.clone());
        assert_eq!(f.names("claude", &f.project, Some(&profile)).await, ["personal-a", "window-skill"]);
        let default_verified = chat_profiles::still_default(&builtin_spec("claude").unwrap());
        if default_verified {
            assert!(f.mgr.probe("claude", false).await.unwrap().draft_config.is_empty());
        }
        *f.failure.lock() = None;
        let probe = f.mgr.probe_profile("claude", false, &id, Some(&key)).await.unwrap();
        assert_eq!(values(&probe.draft_config, "model"), ["model-fixture_a"]);
        if default_verified {
            let probe = f.mgr.probe("claude", false).await.unwrap();
            assert_eq!(values(&probe.draft_config, "model"), ["model-default"]);
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn discovery_of_a_named_profile_checks_its_binding_and_account_before_starting() {
        let f = fixture();
        let (id, key) = f.profile("fixture_a");
        let dir = f.home.join(".claude-fixture_a");
        let env = [("CLAUDE_CONFIG_DIR".to_owned(), dir.to_str().unwrap().to_owned())].into();
        let mut spec = builtin_spec("claude").unwrap();
        chat_profiles::apply(&mut spec, Some(&f.home), &id, Some(&key), &env, false).unwrap();
        // Never a real CLI: were the checks skipped, starting this would only fail to spawn.
        spec.command = f.home.join("missing-claude").to_string_lossy().into_owned();

        let mut overridden = spec.clone();
        overridden.env.push(("ANTHROPIC_AUTH_TOKEN".into(), "synthetic-presence-only".into()));
        let error = native::claude::discover(overridden, f.project.clone()).await.err().unwrap();
        assert!(error.contains("account or backend override"), "{error}");

        fs::remove_dir_all(&dir).unwrap();
        let error = native::claude::discover(spec, f.project.clone()).await.err().unwrap();
        assert!(error.contains("no longer available"), "{error}");
    }
}
