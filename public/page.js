const $ = (id) => document.getElementById(id);

/** What the server says, or null after telling why there is nothing. */
async function ask(path, body) {
  $("says").textContent = "";
  try {
    const answer = await fetch(path, body && { method: "POST", body: JSON.stringify(body) });
    const data = await answer.json().catch(() => ({}));
    if (answer.ok) return data;
    if (answer.status === 401) $("enter").hidden = false;
    $("says").textContent = answer.status === 429 ? "Too many tries. Wait a minute" : data.error ?? `The server answered ${answer.status}`;
  } catch {
    $("says").textContent = "No connection";
  }
  return null;
}

/** An element with a text or other elements in it. Always as text: what players write is never read as HTML. */
function make(tag, inside = [], more = {}) {
  const made = Object.assign(document.createElement(tag), more);
  made.append(...[inside].flat());
  return made;
}

/** With `sure` only a second tap does it. */
function button(title, about, act, { sure = false, main = false } = {}) {
  const made = make("button", title, { type: "button", className: main ? "main" : "" });
  made.setAttribute("aria-label", `${title}: ${about}`);
  let asked = !sure;
  made.onclick = async () => {
    if (!asked) {
      asked = true;
      made.textContent = "Sure?";
      setTimeout(() => ((asked = false), (made.textContent = title)), 4000);
    } else {
      made.disabled = true;
      await act();
      made.disabled = false;
    }
  };
  return made;
}

async function show(tab) {
  for (const one of ["reports", "players"]) {
    $(one).hidden = one !== tab;
    $(`${one}-tab`).toggleAttribute("aria-current", one === tab);
  }
  await (tab === "reports" ? showReports() : showPlayers());
}

// ------------------------------------------------------------------ reports

const STATES = { new: "New", approved: "Approved", declined: "Declined", done: "Done" };
let reports = [];

async function showReports() {
  const got = await ask("/api/reports");
  if (!got) return;
  $("tabs").hidden = false;
  // New ones first, then the latest.
  const isNew = (r) => !r.issue && r.state === "new";
  reports = got.reports.sort((a, b) => isNew(b) - isNew(a) || b.made.localeCompare(a.made));
  const chosen = $("by").value;
  $("by").replaceChildren(make("option", "Everybody", { value: "" }), ...[...new Set(reports.map((r) => r.by))].sort().map((name) => make("option", name, { value: name })));
  $("by").value = reports.some((r) => r.by === chosen) ? chosen : "";
  listReports();
}

function listReports() {
  const by = $("by").value, state = $("state").value;
  const some = reports.filter((r) => (by === "" || r.by === by) && (state === "" || state === (r.issue ? "issue" : r.state)));
  $("lines").replaceChildren(...some.map(reportLine));
  if (some.length === 0) $("lines").append(make("li", "Nothing here."));
}

function reportLine(report) {
  const about = [report.issue ? `GitHub #${report.issue}` : `Report ${report.number}, ${STATES[report.state]}`, `build ${report.build || "unknown"}`, new Date(report.made).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })];
  const head = [make("span", report.kind === "idea" ? "Idea " : "Bug ", { className: "tag" }), report.title, make("small", `${report.by}. ${about.join(", ")}`)];
  if (report.issue) {
    const link = make("a", "Open it on GitHub", { href: `https://github.com/neistadt/pixel-rpg/issues/${report.issue}` });
    return make("li", [make("div", head), link]);
  }
  const inside = make("div");
  const all = make("details", [make("summary", head), inside]);
  all.ontoggle = async () => {
    if (!all.open || inside.hasChildNodes()) return;
    const got = await ask(`/api/reports/${report.number}`);
    if (got) inside.replaceChildren(...reportText(got));
  };
  const act = (what) => async () => {
    if (await ask(`/api/reports/${report.number}`, { do: what })) await showReports();
  };
  const buttons = make("div", [], { className: "buttons" });
  if (report.state !== "approved" && report.state !== "done") buttons.append(button("Approve", report.title, act("approve"), { main: true }));
  if (report.state === "approved") buttons.append(button("Done", report.title, act("done"), { main: true }));
  if (report.state === "new" || report.state === "approved") buttons.append(button("Decline", report.title, act("decline")));
  buttons.append(button("Delete", report.title, act("delete"), { sure: true }));
  return make("li", [all, buttons]);
}

/** The words, the picture, the table and the history of a report's text, as `BugReport.write` in the game puts them together. */
function reportText(report) {
  const at = report.body.lastIndexOf("\n| | |\n");
  const words = (at < 0 ? report.body : report.body.slice(0, at)).replace("<!-- files -->", "").trim();
  const rest = at < 0 ? "" : report.body.slice(at);
  const url = (name) => `/api/reports/${report.number}/${name}`;
  const facts = [...rest.matchAll(/^\| (.+?) \| (.*) \|$/gm)].flatMap(([, key, text]) => [make("dt", key), make("dd", text.replaceAll("\\|", "|"))]);
  const history = /\n```\n([\s\S]*?)\n```/.exec(rest)?.[1];
  return [
    make("p", words, { className: "said" }),
    ...report.files.filter((f) => f.name.endsWith(".webp")).map((f) => make("img", [], { className: "shot", src: url(f.name), alt: "The screen when it was reported" })),
    make("dl", facts),
    ...(history ? [make("details", [make("summary", "What happened last"), make("pre", history)])] : []),
    ...(report.files.length > 0 ? [make("p", ["Files: ", ...report.files.flatMap((f, i) => [i > 0 ? ", " : "", make("a", f.name, { href: url(f.name) })])])] : []),
  ];
}

// ------------------------------------------------------------------ players

const PLACES = { github: "GitHub", google: "Google", invite: "a code" };

async function showPlayers() {
  const got = await ask("/api/admin/players");
  if (!got) return;
  // Who waits comes first.
  $("people").replaceChildren(...got.players.sort((a, b) => (b.state === "waiting") - (a.state === "waiting")).map(playerLine));
  if (got.players.length === 0) $("people").append(make("li", "Nobody has signed in from the game yet."));
  $("key").textContent = got.key ? `Claude can read the reports with the key from ${new Date(got.key).toLocaleDateString()}, and nothing else.` : "Claude can't read the private reports yet. A key lets it read them, and nothing else.";
  const act = (what) => async () => {
    const made = await ask("/api/admin/key", { do: what });
    if (!made) return;
    await showPlayers();
    if (made.key) $("key").replaceChildren("Save it as a network secret for this site in Claude's cloud environment. It isn't shown again:", make("span", made.key, { className: "code" }));
  };
  $("key-buttons").replaceChildren(button(got.key ? "Make a new one" : "Make a key", "Claude", act("make"), { sure: got.key !== null }), ...(got.key ? [button("End it", "Claude", act("end"), { sure: true })] : []));
}

const showCode = (name, code) => $("says").replaceChildren(`The code for ${name}, for one phone and a week. In the game: TUNE, Settings, sign in.`, make("span", code, { className: "code" }));

function playerLine(player) {
  const from = PLACES[player.id.split("-")[0]] ?? "";
  const state = { waiting: "Waiting for you", approved: "Approved", blocked: "Blocked" }[player.state];
  const account = player.account !== player.name ? ` as ${player.account}` : "";
  const line = make("li", make("div", [player.name, make("small", `${state}, with ${from}${account}, first here ${new Date(player.made).toLocaleDateString()}`)]), { className: player.state });
  const act = (what, name) => async () => {
    const got = await ask("/api/admin/players", { id: player.id, do: what, name: name?.() });
    if (!got) return;
    await showPlayers();
    if (got.code) showCode(player.name, got.code);
  };
  const buttons = make("div", [], { className: "buttons" });
  if (!player.admin) {
    const name = make("input", [], { value: player.name, maxLength: 40, autocomplete: "off" });
    name.setAttribute("aria-label", `What you call ${player.name}`);
    line.append(name);
    if (player.state !== "approved") buttons.append(button("Approve", player.name, act("approve", () => name.value), { main: true }));
    else buttons.append(button("Rename", player.name, act("rename", () => name.value)));
  }
  if (player.id.startsWith("invite-") && player.state === "approved") buttons.append(button("New code", player.name, act("code")));
  if (player.state !== "waiting") buttons.append(button("Sign out phones", player.name, act("sign out"), { sure: true }));
  if (player.state !== "blocked" && !player.admin) buttons.append(button("Block", player.name, act("block"), { sure: true }));
  line.append(buttons);
  return line;
}

$("add").onsubmit = async (event) => {
  event.preventDefault();
  const name = $("name").value.trim();
  const got = await ask("/api/admin/players", { do: "add", name });
  if (!got) return;
  $("name").value = "";
  await showPlayers();
  showCode(name, got.code);
  $("says").scrollIntoView();
};
$("reports-tab").onclick = () => show("reports");
$("players-tab").onclick = () => show("players");
$("by").onchange = $("state").onchange = listReports;

// Only right after signing in: just opening this page asks the server nothing.
if (location.hash === "#in") {
  $("enter").hidden = true;
  await show("reports");
}
