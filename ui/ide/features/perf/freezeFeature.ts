/**
 * The freeze recorder with its two actions. Separate from the rest of the perf feature, so
 * OmniTerm's workbench can mount it without the memory indicator and the dev overlay.
 */
import { registerActions, type Action } from "@/platform/actions";
import { writeClipboardText } from "@/platform/clipboard";
import { tx } from "@/platform/i18n";
import { notifications } from "@/workbench/contributions";

import { freezeReport } from "./freezeReport";
import { clearFreezes, readFreezes, startFreezeRecorder } from "./freezes";

function freezeActions(): Action[] {
  return [
    {
      id: "perf.copyFreezeReport",
      title: "Copy Freeze Report",
      category: "Help",
      description: "Copy when this window stopped responding and which code was busy",
      icon: "copy",
      keywords: ["freeze", "lag", "slow", "hang", "diagnostics"],
      run: async () => {
        const freezes = readFreezes();
        try {
          await writeClipboardText(freezeReport(freezes));
          notifications().notify({
            level: "info",
            title: "Freeze report copied",
            body: tx`Freezes in the report: ${freezes.length}.`,
            key: "perf.freezeReport",
          });
        } catch (e) {
          notifications().notify({
            level: "error",
            title: "Could not copy the freeze report",
            body: e instanceof Error ? e.message : String(e),
            key: "perf.freezeReport",
          });
        }
      },
    },
    {
      id: "perf.clearFreezeReport",
      title: "Clear Freeze Report",
      category: "Help",
      description: "Forget the recorded freezes",
      icon: "trash",
      keywords: ["freeze", "lag", "reset"],
      run: () => {
        clearFreezes();
        notifications().notify({ level: "info", title: "Freeze report cleared", key: "perf.freezeReport" });
      },
    },
  ];
}

export function activateFreezeRecorder(): () => void {
  const stop = startFreezeRecorder();
  const unregister = registerActions(freezeActions());
  return () => {
    unregister();
    stop();
  };
}
