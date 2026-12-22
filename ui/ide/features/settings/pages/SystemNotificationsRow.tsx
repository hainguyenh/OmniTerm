import { useEffect, useState } from "react";
import { commands, isTauri } from "@/platform/ipc";
import { Toggle } from "../components/Form";
import { useSetting } from "../components/context";

/** Settings › Notifications: off and locked where the system would drop every notification. */
export function SystemNotificationsRow() {
  const [on, set] = useSetting<boolean>("notifications.os");
  const [available, setAvailable] = useState(true);
  useEffect(() => {
    if (!isTauri()) return;
    let current = true;
    void commands.windowCanNotifyOs().then(
      (can) => current && setAvailable(can),
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, []);
  return (
    <Toggle
      label="Use system notifications instead of in-app balloons"
      checked={available && !!on}
      onChange={set}
      disabled={!available}
      hint={
        available
          ? undefined
          : "Not available in the portable version: Windows shows notifications only for installed apps. Install OmniTerm to use them."
      }
    />
  );
}
