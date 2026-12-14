//! The line being typed at the prompt, with a cursor and Up/Down history.

#[derive(Debug, Default)]
pub struct LineEditor {
    text: Vec<char>,
    cursor: usize,
    browsing: Option<usize>,
    draft: Vec<char>,
}

impl LineEditor {
    pub fn text(&self) -> String {
        self.text.iter().collect()
    }

    pub fn cursor(&self) -> usize {
        self.cursor
    }

    pub fn insert(&mut self, c: char) {
        self.text.insert(self.cursor, c);
        self.cursor += 1;
    }

    pub fn backspace(&mut self) {
        if self.cursor == 0 {
            return;
        }
        self.cursor -= 1;
        self.text.remove(self.cursor);
    }

    pub fn left(&mut self) {
        self.cursor = self.cursor.saturating_sub(1);
    }

    pub fn right(&mut self) {
        self.cursor = (self.cursor + 1).min(self.text.len());
    }

    pub fn set(&mut self, text: &str) {
        self.text = text.chars().collect();
        self.cursor = self.text.len();
    }

    pub fn take(&mut self) -> String {
        let text = self.text();
        *self = Self::default();
        text
    }

    pub fn older(&mut self, history: &[String]) {
        let next = match self.browsing {
            None if history.is_empty() => return,
            None => {
                self.draft = self.text.clone();
                history.len() - 1
            }
            Some(index) => index.saturating_sub(1),
        };
        self.browsing = Some(next);
        self.set(&history[next]);
    }

    pub fn newer(&mut self, history: &[String]) {
        let Some(index) = self.browsing else { return };
        if index + 1 < history.len() {
            self.browsing = Some(index + 1);
            self.set(&history[index + 1]);
            return;
        }
        self.browsing = None;
        let draft: String = self.draft.iter().collect();
        self.set(&draft);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn typed(text: &str) -> LineEditor {
        let mut editor = LineEditor::default();
        text.chars().for_each(|c| editor.insert(c));
        editor
    }

    #[test]
    fn typing_moving_and_deleting() {
        let mut editor = typed("cd gaden");
        editor.left();
        editor.left();
        editor.left();
        editor.insert('r');
        assert_eq!(editor.text(), "cd garden");
        editor.right();
        editor.right();
        editor.right();
        editor.right();
        editor.backspace();
        assert_eq!((editor.text().as_str(), editor.cursor()), ("cd garde", 8));
        assert_eq!(editor.take(), "cd garde");
        assert_eq!(editor.text(), "");
    }

    #[test]
    fn history_goes_back_and_returns_to_the_draft() {
        let history = vec!["ls".to_string(), "cd garden".to_string()];
        let mut editor = typed("ca");
        editor.older(&history);
        assert_eq!(editor.text(), "cd garden");
        editor.older(&history);
        editor.older(&history);
        assert_eq!(editor.text(), "ls");
        editor.newer(&history);
        editor.newer(&history);
        assert_eq!(editor.text(), "ca");
    }
}
