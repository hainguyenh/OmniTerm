//! Editing the messages that wait for a turn: their order, and joining one to the one before.
//!
//! Messages are named by id, never by position, since the queue drains while the user looks at
//! it. One on its way (the `steering` lock is held) or whose delivery was never confirmed is left
//! as it is: changing it could send it twice.

use ide_core::{IdeError, IdeResult};

use crate::{AgentManager, AgentQueued};

impl AgentManager {
    /// Puts the queued message `queued` just before `before`, or last.
    pub fn move_queued(&self, id: &str, queued: &str, before: Option<&str>) -> IdeResult<()> {
        self.edit_queue(id, |queue| {
            let from = position(queue, queued)?;
            if before == Some(queued) {
                return Ok(());
            }
            let to = before.map(|before| position(queue, before)).transpose()?.unwrap_or(queue.len());
            confirmed(&queue[from])?;
            let item = queue.remove(from);
            queue.insert(if to > from { to - 1 } else { to }, item);
            Ok(())
        })
    }

    /// Joins the queued message `queued` to `into`, which must be the one right before it: its
    /// text goes on a new line, its files (each once) and images follow.
    pub fn merge_queued(&self, id: &str, queued: &str, into: &str) -> IdeResult<()> {
        self.edit_queue(id, |queue| {
            let from = position(queue, queued)?;
            let to = position(queue, into)?;
            if to + 1 != from {
                return Err(IdeError::invalid("the queue changed; try again"));
            }
            confirmed(&queue[from])?;
            confirmed(&queue[to])?;
            let next = queue.remove(from).prompt;
            let prompt = &mut queue[to].prompt;
            if !prompt.text.is_empty() && !next.text.is_empty() {
                prompt.text.push('\n');
            }
            prompt.text.push_str(&next.text);
            for file in next.files {
                if !prompt.files.contains(&file) {
                    prompt.files.push(file);
                }
            }
            prompt.images.extend(next.images);
            Ok(())
        })
    }

    /// Changes the queue while no message is on its way; `edit` fails before it changes anything.
    fn edit_queue(&self, id: &str, edit: impl FnOnce(&mut Vec<AgentQueued>) -> IdeResult<()>) -> IdeResult<()> {
        let task = self.task(id)?;
        let _guard = task.steering.try_lock().map_err(|_| IdeError::invalid("a message is being sent"))?;
        edit(&mut task.state.lock().task.queue)?;
        task.persist();
        task.emit_task();
        Ok(())
    }
}

fn position(queue: &[AgentQueued], id: &str) -> IdeResult<usize> {
    queue.iter().position(|q| q.id == id).ok_or_else(|| IdeError::not_found("already sent"))
}

fn confirmed(item: &AgentQueued) -> IdeResult<()> {
    if item.delivery_uncertain {
        return Err(IdeError::invalid("delivery unconfirmed: check the conversation first"));
    }
    Ok(())
}
