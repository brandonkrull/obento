//! Splits a typed line into words, with quotes and `>` / `>>` to save into a file.

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Redirect {
    pub target: String,
    pub append: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct CommandLine {
    pub words: Vec<String>,
    pub redirect: Option<Redirect>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ParseProblem {
    UnclosedQuote(char),
    MissingTarget,
}

#[derive(Debug, PartialEq, Eq)]
enum Token {
    Word(String),
    Save { append: bool },
}

pub fn parse(line: &str) -> Result<CommandLine, ParseProblem> {
    let mut command = CommandLine::default();
    let mut tokens = tokenize(line)?.into_iter();
    while let Some(token) = tokens.next() {
        match token {
            Token::Word(word) => command.words.push(word),
            Token::Save { append } => match tokens.next() {
                Some(Token::Word(target)) => command.redirect = Some(Redirect { target, append }),
                _ => return Err(ParseProblem::MissingTarget),
            },
        }
    }
    Ok(command)
}

fn tokenize(line: &str) -> Result<Vec<Token>, ParseProblem> {
    let mut tokens = Vec::new();
    let mut word: Option<String> = None;
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            ' ' | '\t' => flush(&mut word, &mut tokens),
            '"' | '\'' => {
                let current = word.get_or_insert_with(String::new);
                loop {
                    match chars.next() {
                        Some(end) if end == c => break,
                        Some(inner) => current.push(inner),
                        None => return Err(ParseProblem::UnclosedQuote(c)),
                    }
                }
            }
            '>' => {
                flush(&mut word, &mut tokens);
                let append = chars.next_if_eq(&'>').is_some();
                tokens.push(Token::Save { append });
            }
            other => word.get_or_insert_with(String::new).push(other),
        }
    }
    flush(&mut word, &mut tokens);
    Ok(tokens)
}

fn flush(word: &mut Option<String>, tokens: &mut Vec<Token>) {
    if let Some(done) = word.take() {
        tokens.push(Token::Word(done));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn words(line: &str) -> Vec<String> {
        parse(line).unwrap().words
    }

    #[test]
    fn words_split_on_spaces_and_quotes_keep_them_together() {
        assert_eq!(words("  cd   garden "), ["cd", "garden"]);
        assert_eq!(
            words(r#"echo "hello  there" 'pip'"#),
            ["echo", "hello  there", "pip"]
        );
        assert_eq!(words(r#"echo """#), ["echo", ""]);
        assert!(words("").is_empty());
    }

    #[test]
    fn saving_into_a_file() {
        let line = parse("echo hi > note.txt").unwrap();
        assert_eq!(line.words, ["echo", "hi"]);
        assert_eq!(
            line.redirect,
            Some(Redirect {
                target: "note.txt".into(),
                append: false
            })
        );
        let appended = parse("echo more>>note.txt").unwrap();
        assert_eq!(appended.words, ["echo", "more"]);
        assert!(appended.redirect.unwrap().append);
    }

    #[test]
    fn problems_are_reported() {
        assert_eq!(parse("echo \"hi"), Err(ParseProblem::UnclosedQuote('"')));
        assert_eq!(parse("echo hi >"), Err(ParseProblem::MissingTarget));
        assert_eq!(parse("echo hi > >"), Err(ParseProblem::MissingTarget));
    }
}
