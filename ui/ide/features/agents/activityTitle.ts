const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** What may follow a folder's path where it ends: a separator, or the end of the word. */
const PATH_END = "(?=[\\\\/\\s;&|\"'`)]|$)";

/**
 * Matches `cwd` however the agent's shell spells it: `D:\a\b`, `D:/a/b`, or Git Bash's and
 * WSL's `/d/a/b` and `/mnt/d/a/b`. `null` for a root, which says nothing about a project.
 */
function folderPattern(cwd: string): { source: string; flags: string } | null {
  const drive = /^([a-z]):(?=[\\/]|$)/i.exec(cwd)?.[1];
  const segments = (drive ? cwd.slice(2) : cwd).split(drive ? /[\\/]+/ : /\/+/).filter(Boolean);
  if (!segments.length) return null;
  const separator = drive ? "[\\\\/]+" : "/+";
  const path = segments.map((s) => escapeRegExp(s).replaceAll(" ", "\\\\? ")).join(separator);
  const root = drive ? `(?:${drive}:|(?:/mnt|/cygdrive)?/${drive})` : "";
  return { source: `${root}${separator}${path}${PATH_END}`, flags: drive ? "i" : "" };
}

/**
 * An agent's step as its one-line summary: going to the task's own folder first says nothing
 * and is left out, and folders inside it read `./child`. Other folders stay as they are.
 */
export function activityTitle(title: string, cwd: string): string {
  const folder = folderPattern(cwd);
  if (!folder) return title;
  const { source, flags } = folder;
  const enter = new RegExp(`^\\s*(?:cd(?:\\s+/d)?|Set-Location)\\s+(["']?)${source}[\\\\/]*\\1\\s*(?:;|&&|\\n|$)\\s*`, flags);
  return title
    .replace(enter, "")
    .replace(new RegExp(`(^|[\\s"'\`(=;&|])${source}([^\\s"'\`;&|)]*)`, `g${flags}`), (_, before: string, rest: string) => {
      const child = rest.replace(/\\(?=\S)/g, "/").replace(/^\/+/, "");
      return `${before}${child ? `./${child}` : "."}`;
    });
}
