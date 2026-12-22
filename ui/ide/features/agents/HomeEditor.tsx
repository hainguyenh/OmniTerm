/** New Task page: one prompt box with the agent and its settings; where it works under it. */
import clsx from "clsx";
import { useEffect, useId, useRef, useState } from "react";
import type { AgentProbe, AgentProvider, AgentTask, Branch } from "@/bindings";
import { executeAction } from "@/platform/actions";
import { call, commands, isTauri } from "@/platform/ipc";
import { useRemote } from "@/platform/remote";
import { useTx, useTxTemplate } from "@/platform/i18n";
import { basename, useProject } from "@/platform/project";
import { Icon, Select, T, Toggle, tooltipAttrs, type SelectOption } from "@/ui";
import type { EditorInput } from "@/workbench/contributions";
import { confirm } from "@/workbench/messages";
import { Composer } from "./Composer";
import { SubmitButton } from "./SubmitButton";
import { canSend, emptyDraft } from "./composerModel";
import { ChatProfilePicker } from "./ChatProfilePicker";
import { useClaudeProfiles } from "../../../utils/useClaudeProfiles";
import { useChatProfiles } from "./chatProfiles";
import { matchesNamedProfile, sameDraftProfile, verifiedDefaultProfile, type ChatProfileSelection } from "./profileIdentity";
import { DraftConfigPickers } from "./DraftConfigPickers";
import { draftFolder, providerIcon } from "./model";
import { ChatFolderActions } from "./ChatFolderActions";
import { ChatSidebarToggle, DraftChatSidebar } from "./ChatSidebar";
import sidebarStyles from "./ChatSidebar.module.css";
import { ADD_AGENT, providerOptions as agentOptions } from "./providerOptions";
import {
  HOME,
  NO_COMMANDS,
  draftConfig,
  refreshProviders,
  setDraftOption,
  startTask,
  updateDraft,
  useAgentCommands,
  useAgents,
} from "./store";
import { useAgentSettings } from "./agentSettings";
import { DraftQuota } from "./DraftQuota";
import { historyFolderKey, SessionHistory } from "./SessionHistory";
import { ExternalSessionHistory } from "./ExternalSessionHistory";
import { pickWelcomeMessage } from "./welcomeMessages";
import { usePhoneBrowser } from "../../../web/useLayoutSize";
import styles from "./Home.module.css";

export function HomeEditor({ docked = false }: { docked?: boolean; input?: EditorInput }) {
  const tx = useTx();
  const txTemplate = useTxTemplate();
  const sidebarId = useId();
  const phone = usePhoneBrowser();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [welcome] = useState(() => pickWelcomeMessage());
  const [externalHistoryOpen, setExternalHistoryOpen] = useState(false);
  const draft = useAgents((s) => s.draft);
  const providers = useAgents((s) => s.providers);
  const providerListReady = useAgents((s) => s.loaded);
  const history = useAgents((s) => s.history);
  const composer = useAgents((s) => s.composers.get(HOME)) ?? emptyDraft();
  const project = useProject((s) => s.project);
  const selected = draft.projectRoot;
  const members = project?.workspace?.projects ?? [];
  const root = draftFolder(project, selected);
  const [repoState, setRepoState] = useState<{
    root: string;
    branches: Branch[];
    current: string | null;
    isGit: boolean;
  } | null>(null);
  const branches = repoState?.root === root ? repoState.branches : [];
  const current = repoState?.root === root ? repoState.current : null;
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const folderPlans = useRef(new Map<string, { base: string | null; isolation: "worktree" | "local" }>());
  const question = useRef<AbortController | null>(null);
  useEffect(() => () => question.current?.abort(), [root]);

  useEffect(() => { void refreshProviders(); }, []);

  useEffect(() => {
    let live = true;
    const repo = project?.workspace ? root : null;
    void Promise.all([call(commands.vcsBranchInfo(repo)), call(commands.vcsBranches(repo))])
      .then(([info, list]) => {
        if (!live) return;
        setRepoState({ root, branches: list.filter((b) => !b.remote), current: info.head, isGit: true });
      })
      .catch(() => {
        if (live) setRepoState({ root, branches: [], current: null, isGit: false });
      });
    return () => {
      live = false;
    };
  }, [root, project?.workspace]);

  const remote = useRemote((s) => s.session);
  const profiles = useChatProfiles();
  const terminals = useClaudeProfiles(draft.provider === "claude");
  const profileReady = draft.profileId == null
    || profiles.some((profile) => profile.agent === draft.provider && sameDraftProfile(profile, draft));
  const profileBindingKey = profileReady ? draft.profileBindingKey : null;
  const provider = providers.find((p) => p.id === draft.provider);
  const agentSettings = useAgentSettings();
  const native = provider?.id === "claude" || provider?.id === "codex";
  // The existing host probe runs in the window root. Never present that catalog
  // as the selected sibling's if it can have its own provider configuration.
  const atProbeRoot = !!project?.root && historyFolderKey(project.root) === historyFolderKey(root);
  // A named profile (Claude only) is asked itself, so its answer is never another account's.
  const probeable = draft.profileId == null || (provider?.id === "claude" && profileReady);
  const probe = useProbe(project?.trusted && atProbeRoot && native && provider?.installed && probeable
    ? provider : undefined, project?.root, draft.profileId ?? null, profileBindingKey ?? null);
  // Use only the latest settings actually reported by the exact profile. The
  // provider-wide cache can contain another account's models or permissions.
  const lastMatchingTask = useAgents((s) => {
    if (!project?.trusted || !provider?.installed || !profileReady) return;
    let latest: AgentTask | undefined;
    for (const task of s.tasks.values()) {
      if (task.provider !== provider.id || !task.config.length ||
        historyFolderKey(task.projectRoot ?? task.cwd) !== historyFolderKey(root) || !(draft.profileId != null
        ? matchesNamedProfile(task, provider.id, { ...draft, profileBindingKey })
        : probe?.defaultProfileVerified && verifiedDefaultProfile(task))) continue;
      if (!latest || (task.updatedMs ?? 0) > (latest.updatedMs ?? 0)) latest = task;
    }
    return latest;
  });
  const configProvider = provider?.installed
    ? provider.id === "claude" || provider.id === "codex"
      ? {
        ...provider,
        config: probe?.draftConfig?.length ? probe.draftConfig
          : (lastMatchingTask?.config ?? [])
            .filter((option) => ["model", "mode", "collaboration_mode", "approval", "permissions"].includes(option.category ?? ""))
            .map((option) => ({ ...option, current: null })),
        thoughtLevels: probe?.draftThoughtLevels ?? {},
      }
      : provider
    : undefined;
  // The provider-wide cache is the default account's, in the window root.
  const agentCommands = useAgentCommands(
    project?.trusted && provider?.installed && profileReady ? provider.id : undefined,
    null,
    draft.profileId == null && atProbeRoot ? (provider?.commands ?? NO_COMMANDS) : NO_COMMANDS,
    { root, profileId: draft.profileId ?? null, profileBindingKey: profileBindingKey ?? null },
  );
  const providerOptions: SelectOption[] = agentOptions(providers, tx, providerIcon);
  // Without git under the project there are no worktrees: force the local checkout.
  const isGit = project?.workspace ? repoState?.root === root && repoState.isGit : (project?.isGit ?? false);
  const isolation = isGit && (!selected || selected === root) ? draft.isolation : "local";
  const worktree = isolation === "worktree";
  const base = worktree ? draft.base ?? current : current;
  const localBranches = branches.map((b) => b.name);
  if (current && !localBranches.includes(current)) localBranches.unshift(current);
  const missingBase = worktree && draft.base !== null && !localBranches.includes(draft.base);
  const chooseBranch = async (name: string) => {
    if (name === base || choosing || starting) return;
    if (!worktree) {
      // Never check out another branch in the user's live working directory.
      const pending = new AbortController();
      question.current = pending;
      setChoosing(true);
      try {
        const ok = await confirm({
          title: tx("Use worktree?"),
          message: tx`Start a new worktree from ${name} in ${basename(root)} when you press Start? Your local checkout will not change.`,
          ok: tx("Use worktree"),
          signal: pending.signal,
        });
        if (!ok || pending.signal.aborted || useAgents.getState().draft !== draft) return;
      } finally {
        question.current = null;
        setChoosing(false);
      }
    }
    updateDraft({ projectRoot: root, isolation: "worktree", isolationChosen: true, base: name === current ? null : name });
  };
  const confirmDraftAccountChange = async () => {
    if (!canSend(composer) && !composer.files.length) return true;
    const pending = new AbortController();
    question.current = pending;
    setChoosing(true);
    try {
      const ok = await confirm({
        title: tx("Switch chat profile?"),
        message: tx("This draft will use the newly selected account when you press Start."),
        ok: tx("Switch profile"),
        signal: pending.signal,
      });
      return ok && !pending.signal.aborted && useAgents.getState().draft === draft;
    } finally {
      question.current = null;
      setChoosing(false);
    }
  };
  const chooseProfile = async (profile: ChatProfileSelection | null) => {
    if (starting || choosing || question.current || sameDraftProfile(draft, profile ?? {})) return;
    if (!(await confirmDraftAccountChange()) || useAgents.getState().draft !== draft) return;
    setError(null);
    updateDraft({
      profileId: profile?.profileId ?? null,
      profileBindingKey: profile?.profileBindingKey ?? null,
      config: {},
      thoughtLevels: {},
    });
  };
  const chooseProvider = async (id: string) => {
    if (id === ADD_AGENT) {
      void executeAction("agents.addAgent");
      return;
    }
    if (id === draft.provider || starting || choosing || question.current ||
      useAgents.getState().providers.find((choice) => choice.id === id)?.installed !== true) return;
    if (draft.profileId != null && !(await confirmDraftAccountChange())) return;
    if (useAgents.getState().draft !== draft ||
      useAgents.getState().providers.find((choice) => choice.id === id)?.installed !== true) return;
    setError(null);
    updateDraft({ provider: id, config: {} });
  };
  const canStart =
    project?.trusted === true && profileReady && canSend(composer) && provider?.installed === true &&
    !starting && !choosing && !missingBase &&
    (!project?.workspace || repoState?.root === root);

  const start = () => {
    const current = useAgents.getState();
    if (!canStart || current.draft !== draft || current.providers.find((choice) => choice.id === draft.provider) !== provider) return;
    setStarting(true);
    setError(null);
    startTask(isolation, project?.workspace ? root : null, configProvider)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setStarting(false));
  };
  const defaults = agentSettings.defaults;
  const config = draftConfig(configProvider, draft, (provider && defaults[provider.id]) || {});
  const selectConfig = (id: string, value: string | null) => {
    if (!starting && !choosing && useAgents.getState().draft === draft)
      setDraftOption(id, value, configProvider);
  };

  const home = (
    <div className={clsx(styles.home, docked && styles.docked)} hidden={(docked || phone) && sidebarOpen}>
      <div className={styles.inner}>
        {!docked && (
          <h1 className={styles.heading}>
            <T>{welcome}</T>
          </h1>
        )}
        {/* Above the box, like the running session's state line. */}
        <div className={styles.where}>
          {members.length > 1 ? (
            <Select
              variant="ghost"
              aria-label={tx("Project")}
              className={styles.projectPicker}
              searchable
              value={root}
              disabled={starting || choosing}
              options={members.map((path) => ({ value: path, label: basename(path), detail: path }))}
              onChange={(path) => {
                if (path === root) return;
                folderPlans.current.set(root, { isolation, base: worktree ? draft.base : null });
                const plan = folderPlans.current.get(path);
                updateDraft({
                  projectRoot: path,
                  base: plan?.base ?? null,
                  isolation: plan?.isolation ?? "local",
                  isolationChosen: !!plan,
                });
                setError(null);
              }}
            />
          ) : (
            <span className={styles.project} {...tooltipAttrs(root, undefined, true)}>
              {members.length ? basename(root) : project?.name}
            </span>
          )}
          {isGit && (
            <>
              {localBranches.length > 0 && (
                <>
                  {!docked && <span className={styles.note}>{worktree ? tx("from") : tx("on")}</span>}
                  <Select
                    variant="ghost"
                    aria-label="Branch"
                    className={styles.basePicker}
                    value={base}
                    placeholder={missingBase ? tx("Choose a branch") : tx("Detached HEAD")}
                    options={localBranches.map((name) => ({ value: name, label: name, verbatim: true, icon: "branch" }))}
                    searchable
                    disabled={starting || choosing}
                    onChange={(name) => void chooseBranch(name)}
                  />
                </>
              )}
              <Toggle
                className={styles.isolation}
                label={tx("Use worktree")}
                aria-label={tx("Use worktree")}
                checked={worktree}
                disabled={starting || choosing || (!worktree && !localBranches.length)}
                onChange={(on) => updateDraft({
                  projectRoot: root,
                  isolation: on ? "worktree" : "local",
                  isolationChosen: true,
                  base: null,
                })}
              />
            </>
          )}
        </div>
        {missingBase && (
          <p className={styles.warning} role="alert">
            <T>The selected branch is unavailable. Choose a branch or turn off Use worktree.</T>
          </p>
        )}
        <Composer
          id={HOME}
          autoFocus
          placeholder={
            docked
              ? "Describe a task…"
              : "Describe a task for the agent. @ references a file or folder, / runs a command"
          }
          root={root}
          projectRoot={root}
          commands={agentCommands}
          history={history}
          config={config}
          onConfig={selectConfig}
          onSubmit={start}
          disabled={!canStart}
          toolbar={
            <>
              <Select
                variant="ghost"
                aria-label="Agent"
                value={provider?.id ?? null}
                placeholder={providerListReady ? tx("Choose an agent") : tx("Checking for agents…")}
                disabled={starting || choosing}
                options={providerOptions}
                onChange={(id) => void chooseProvider(id)}
              />
              <ChatProfilePicker
                key={JSON.stringify([root, draft.provider, draft.profileId, draft.profileBindingKey, !!remote])}
                canCreate={isTauri() && !remote && project?.trusted === true && provider?.installed === true}
                provider={draft.provider}
                profiles={profiles}
                terminals={terminals}
                profileId={draft.profileId}
                profileBindingKey={profileBindingKey}
                disabled={starting || choosing}
                onChange={(choice) => void chooseProfile(choice)}
              />
              {/* A pointer gesture must never carry effort into another draft route. */}
              <DraftConfigPickers
                key={JSON.stringify([root, draft.provider, draft.profileId, profileBindingKey])}
                config={config}
                onChange={selectConfig}
                agentName={provider?.name ?? draft.provider}
                // Claude wrapper chats start in Auto mode unless another mode is chosen.
                started={draft.provider === "claude" ? { mode: "auto" } : undefined}
              />
            </>
          }
          actions={
            <SubmitButton
              provider={draft.provider}
              label={starting ? "Starting…" : "Start"}
              pending={starting}
              disabled={!canStart}
              onClick={start}
            />
          }
        />
        <div className={styles.status}>
          {probe && (!docked || probe.error) && (
            <p className={probe.error ? styles.warning : styles.note}>
              {probe.error
                ? txTemplate(`${provider?.name ?? probe.provider} didn't start: ${probe.error}`)
                : [probe.name, probe.version, probe.protocol].filter(Boolean).join(" · ")}
            </p>
          )}
          <DraftQuota provider={draft.provider} profileId={draft.profileId} profileBindingKey={profileBindingKey}
            allowDefault={probe?.defaultProfileVerified === true} />
        </div>
        {(error || provider?.installed === false) && (
          <p
            className={error || !provider?.installed ? styles.warning : styles.note}
            role={error ? "alert" : undefined}
          >
            {error ?? txTemplate(`${provider?.command ?? draft.provider} was not found on PATH`)}
          </p>
        )}
        {project?.trusted && (
          <>
            <SessionHistory
              key={JSON.stringify([root, draft.provider, draft.profileId, profileBindingKey])}
              profileBindingKey={profileBindingKey}
              root={root}
              members={members}
            />
            <details className={styles.external} onToggle={(event) => setExternalHistoryOpen(event.currentTarget.open)}>
              <summary>
                <Icon name="chevron-right" size={12} className={styles.externalChevron} />
                <T>Sessions from other apps</T>
              </summary>
              {externalHistoryOpen && <ExternalSessionHistory key={project.root} />}
            </details>
          </>
        )}
      </div>
    </div>
  );
  return (
    <div className={clsx(sidebarStyles.chat, (docked || phone) && sidebarStyles.dockedDraft)}>
      <ChatSidebarToggle
        id={sidebarId}
        open={sidebarOpen}
        onToggle={() => setSidebarOpen((open) => !open)}
        actions={<ChatFolderActions target={{ kind: "draft", folder: root }} />}
      />
      <div className={sidebarStyles.draftBody}>
        {home}
        {sidebarOpen && (
          <DraftChatSidebar key={project?.root} id={sidebarId} provider={draft.provider} trusted={project?.trusted === true} />
        )}
      </div>
    </div>
  );
}

/** What the agent reports about itself when it starts (no session is opened). */
function useProbe(
  provider: AgentProvider | undefined,
  root: string | undefined,
  profileId: string | null,
  profileBindingKey: string | null,
): AgentProbe | null {
  const [result, setResult] = useState<{ owner: AgentProvider; key: string; probe: AgentProbe } | null>(null);
  const [focus, setFocus] = useState({ pending: false, revision: 0 });
  useEffect(() => {
    let live = true;
    let revision = 0;
    const refresh = () => {
      const latest = ++revision;
      const previous = useAgents.getState().providers;
      setFocus({ pending: true, revision: latest });
      void refreshProviders().then(() => {
        if (live && latest === revision && useAgents.getState().providers !== previous)
          setFocus({ pending: false, revision: latest });
      });
    };
    window.addEventListener("focus", refresh);
    return () => { live = false; window.removeEventListener("focus", refresh); };
  }, []);
  const key = JSON.stringify([root, profileId, profileBindingKey, focus.revision]);
  useEffect(() => {
    setResult(null);
    if (!provider || focus.pending) return;
    let live = true;
    call(commands.agentProbe(provider.id, false, profileId, profileBindingKey))
      .then((p) => { if (live && p?.provider === provider.id) setResult({ owner: provider, key, probe: p }); })
      .catch(() => {});
    return () => { live = false; };
  }, [provider, key, focus.pending]);
  // Fresh settings can recycle the same provider id and executable. Never let
  // its previous account metadata remain visible while the registry refreshes.
  return result && !focus.pending && result.owner === provider && result.key === key ? result.probe : null;
}
