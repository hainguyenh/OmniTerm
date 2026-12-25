import { describe, expect, it } from "vitest";
import { activityTitle } from "../activityTitle";

const WINDOWS = "D:\\my-repos\\the-machine";

describe("a sub-agent's step in one line", () => {
  it.each([
    ["cd /d/my-repos/the-machine; grep -n x", "grep -n x"],
    ["cd /d/my-repos/the-machine && ls", "ls"],
    ['cd "D:\\my-repos\\the-machine" && ls', "ls"],
    ["cd D:/My-Repos/the-machine/; ls", "ls"],
    ["cd /d D:\\my-repos\\the-machine && dir", "dir"],
    ["Set-Location 'D:\\my-repos\\the-machine'; ls", "ls"],
    ["cd /mnt/d/my-repos/the-machine\nls", "ls"],
    ["cd /d/my-repos/the-machine", ""],
  ])("leaves out going to the task's own folder: %s", (title, shown) => {
    expect(activityTitle(title, WINDOWS)).toBe(shown);
  });

  it.each([
    ["cd /d/my-repos/the-machine/docs/specs; ls", "cd ./docs/specs; ls"],
    ['cd "D:\\my-repos\\the-machine\\docs" && ls', 'cd "./docs" && ls'],
    ["Read D:\\my-repos\\the-machine\\docs\\a.md", "Read ./docs/a.md"],
    ["grep x /d/my-repos/the-machine", "grep x ."],
  ])("shows folders inside it as ./child: %s", (title, shown) => {
    expect(activityTitle(title, WINDOWS)).toBe(shown);
  });

  it.each([
    "cd /d/my-repos/the-machine-2; ls",
    "cd /d/my-repos/other && ls",
    "cd /c/my-repos/the-machine; ls",
    "cat /backup/d/my-repos/the-machine/a",
    "cd docs && ls",
  ])("keeps other folders as they are: %s", (title) => {
    expect(activityTitle(title, WINDOWS)).toBe(title);
  });

  it("follows the case of a POSIX folder", () => {
    expect(activityTitle("cd /home/u/app && ls", "/home/u/app")).toBe("ls");
    expect(activityTitle("cd /home/u/App && ls", "/home/u/app")).toBe("cd /home/u/App && ls");
    expect(activityTitle("cd /home/u/my\\ app/src && ls", "/home/u/my app")).toBe("cd ./src && ls");
  });

  it("changes nothing in a chat opened on a root", () => {
    expect(activityTitle("cd / && ls", "/")).toBe("cd / && ls");
    expect(activityTitle("dir D:\\", "D:\\")).toBe("dir D:\\");
  });
});
