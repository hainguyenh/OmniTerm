//! The page a sign-in link opens: it shows the code to type into OmniTerm and waits.

use crate::login_page::STYLE;
use crate::LoginTheme;

const PAIR_STYLE: &str = r#"
p.note { color: var(--text); }
p.code { color: var(--text); margin: 16px 0; text-align: center; font-size: 36px; font-weight: 600; letter-spacing: 0.2em; font-variant-numeric: tabular-nums; }
a { color: var(--accent); display: inline-block; min-height: 44px; padding-top: 10px; }
"#;

/// The token is read from the fragment, which is then dropped from the address bar and history.
const SCRIPT: &str = r#"
(function () {
  var note = document.getElementById('status')
  var shown = document.getElementById('code')
  var token = location.hash.slice(1)
  history.replaceState(null, '', location.pathname)
  var DEAD = 'This link has expired or was already used. Make a new code in OmniTerm.'
  var LOCKED = 'Too many attempts. Try again later.'
  var until = Date.now() + 150000
  function say(text, failed) { note.textContent = text; note.className = failed ? '' : 'note' }
  function end(text) { shown.hidden = true; say(text, true) }
  function post(path, body) { return fetch(path, { method: 'POST', credentials: 'same-origin', body: body }) }
  function again() { if (Date.now() < until) setTimeout(poll, 1000); else end(DEAD) }
  function poll() {
    post('/pair/status').then(function (answer) {
      if (answer.status === 429) return end(LOCKED)
      return answer.json().then(function (data) {
        if (data.state === 'signedIn') location.replace('/')
        else if (data.state === 'waiting') again()
        else end('OmniTerm cancelled this sign-in or it expired. Make a new code.')
      })
    }).catch(again)
  }
  if (!token) return end(DEAD)
  post('/pair/claim', new URLSearchParams({ token: token })).then(function (answer) {
    if (answer.status === 429) return end(LOCKED)
    if (!answer.ok) return end(DEAD)
    return answer.json().then(function (data) {
      shown.textContent = data.code
      shown.hidden = false
      say('Type this code into OmniTerm on your computer to sign in this device.')
      poll()
    })
  }).catch(function () { end('OmniTerm cannot be reached. Scan the code again.') })
})()
"#;

pub(crate) fn render(theme: Option<&LoginTheme>) -> String {
    let theme = theme.map_or_else(String::new, LoginTheme::css);
    format!(
        r#"<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<link rel="icon" href="data:,">
<title>Sign in to OmniTerm</title>
<style>{STYLE}{PAIR_STYLE}{theme}</style>
</head>
<body>
<main>
<h1>Sign in to OmniTerm</h1>
<p id="status" class="note" role="status">Connecting…</p>
<p id="code" class="code" hidden></p>
<noscript><p>This page needs JavaScript. Sign in with your password instead.</p></noscript>
<a href="/login">Sign in with a password instead</a>
</main>
<script>{SCRIPT}</script>
</body>
</html>
"#
    )
}
