import { tx } from "@/platform/i18n";
import { Checkbox, T } from "@/ui";
import { agentGroup, agentGroupPrefs } from "@/workbench/agentNotifications";
import { useSetting } from "../components/context";
import { SearchLabel } from "../components/Form";
import type { NotificationGroupValid } from "../model/behaviorSchema";
import styles from "./Behavior.module.css";

const SOURCES = [["chat", "Chat wrapper"], ["terminal", "AI terminal"]] as const;
const EVENTS = [["finished", "Agent finished"], ["input", "Needs your input"]] as const;

export function AgentNotificationSettings() {
  const [groups, save] = useSetting<Record<string, NotificationGroupValid>>("notifications.groups");
  return (
    <table className={styles.table} aria-label={tx("AI agent notifications")}>
      <thead>
        <tr>
          <th><T>Event</T></th>
          {SOURCES.map(([source, label]) => <th scope="col" className={styles.center} key={source}><T>{label}</T></th>)}
        </tr>
      </thead>
      <tbody>
        {EVENTS.map(([event, title]) => (
          <tr key={event}>
            <td><SearchLabel text={title} /></td>
            {SOURCES.map(([source, label]) => {
              const key = agentGroup(source, event);
              return (
                <td key={source} className={styles.center}>
                  <Checkbox
                    aria-label={tx`${label}: ${title}`}
                    checked={agentGroupPrefs(groups, source, event).display !== "none"}
                    onChange={(on) => save({
                      ...groups,
                      [key]: { display: on ? "balloon" : "none", log: on },
                    })}
                  />
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
