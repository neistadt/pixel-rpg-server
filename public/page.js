/** Left in the browser by signing in. It lets nobody in, it only says that asking is worth it. */
const SIGNED_IN = "signed-in";
const $ = (id) => document.getElementById(id);

/** What the server says, or null after telling why there is nothing. */
async function ask(path, body) {
  $("says").textContent = "";
  try {
    const answer = await fetch(path, body && { method: "POST", body: JSON.stringify(body) });
    const data = await answer.json().catch(() => ({}));
    if (answer.ok) return data;
    if (answer.status === 401) {
      localStorage.removeItem(SIGNED_IN);
      $("enter").hidden = false;
    }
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
  // A list can only have a value once its options are in it.
  if (tag === "select" && more.value) made.value = more.value;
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

const STATES = { new: "New", approved: "Approved", progress: "In progress", fixed: "Fixed", done: "Done", declined: "Declined" };
const OVER = ["done", "declined"];
/** The report that stays open when the list is made again. */
let opened = 0;
let reports = [];

async function showReports() {
  const got = await ask("/api/reports");
  if (!got) return;
  $("tabs").hidden = false;
  // New ones first, then the latest.
  const isNew = (r) => r.state === "new";
  reports = got.reports.sort((a, b) => isNew(b) - isNew(a) || b.made.localeCompare(a.made));
  const chosen = $("by").value;
  $("by").replaceChildren(make("option", "Everybody", { value: "" }), ...[...new Set(reports.map((r) => r.by))].sort().map((name) => make("option", name, { value: name })));
  $("by").value = reports.some((r) => r.by === chosen) ? chosen : "";
  listReports();
}

function listReports() {
  const by = $("by").value, state = $("state").value;
  const some = reports.filter((r) => (by === "" || r.by === by) && (state === "deleted") === !!r.deleted && (state === "" || state === "deleted" || (state === "issue" ? r.issue : state === "open" ? !OVER.includes(r.state) : state === r.state)));
  $("lines").replaceChildren(...some.map(reportLine));
  if (some.length === 0) $("lines").append(make("li", "Nothing here."));
}

function reportLine(report) {
  const state = (report.deleted ? "Deleted, was " : "") + STATES[report.state] + (report.fixedIn ? ` in build ${report.fixedIn}` : "");
  const about = [`Report ${report.number}, ${state}`, `build ${report.build || "unknown"}`, new Date(report.made).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })];
  const head = [make("span", report.kind === "idea" ? "Idea " : "Bug ", { className: "tag" }), report.title, make("small", `${report.by}. ${about.join(", ")}`)];
  const issue = report.issue ? [make("p", make("a", `On GitHub: #${report.issue}`, { href: `https://github.com/neistadt/pixel-rpg/issues/${report.issue}` }))] : [];
  const inside = make("div");
  const all = make("details", [make("summary", head), inside]);
  all.ontoggle = async () => {
    if (all.open) opened = report.number;
    else if (opened === report.number) opened = 0;
    if (!all.open || inside.hasChildNodes()) return;
    const got = await ask(`/api/reports/${report.number}`);
    if (got) inside.replaceChildren(...reportText(got), ...talk(got));
  };
  all.open = opened === report.number;
  const act = (body) => async () => {
    if (await ask(`/api/reports/${report.number}`, body)) await showReports();
  };
  const buttons = make("div", [], { className: "buttons" });
  if (report.deleted) {
    buttons.append(button("Bring back", report.title, act({ do: "restore" }), { main: true }), button("Erase for good", report.title, act({ do: "erase" }), { sure: true }));
    return make("li", [all, ...issue, buttons]);
  }
  if (report.state === "new") {
    buttons.append(button("Approve to discuss", report.title, act({ do: "state", state: "approved" }), { main: true }), button("Decline", report.title, act({ do: "state", state: "declined" })));
  } else {
    buttons.append(statePicker(report, act));
  }
  if (!report.issue) buttons.append(button("Publish...", report.title, async () => {
    const got = await ask(`/api/reports/${report.number}`);
    if (got) buttons.replaceWith(publishForm(got));
  }));
  buttons.append(button("Delete", report.title, act({ do: "delete" }), { sure: true }));
  return make("li", [all, ...issue, buttons]);
}

/** The words, the picture, the table and the history of a report's text, as `BugReport.write` in the game puts them together. */
function reportText(report) {
  const { words, details: rest } = report;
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

/** Any state at any time. "Fixed" asks in which build first. */
function statePicker(report, act) {
  const picker = make("select", Object.entries(STATES).map(([value, name]) => make("option", name, { value })), { value: report.state });
  picker.setAttribute("aria-label", `State of ${report.title}`);
  picker.onchange = async () => {
    if (picker.value !== "fixed") return act({ do: "state", state: picker.value })();
    const build = make("input", [], { type: "number", min: 1, placeholder: "In which build?" });
    build.setAttribute("aria-label", "The build that fixed it");
    picker.after(build, button("Set to fixed", report.title, () => act({ do: "state", state: "fixed", build: build.value === "" ? undefined : Number(build.value) })(), { main: true }));
    picker.disabled = true;
    build.focus();
  };
  return picker;
}

/** What became of it, and a place to say something. */
function talk(report) {
  const lines = report.talk.map((e) => {
    const did = e.did ? (e.did === "deleted" ? "Deleted" : "Brought back") : e.state ? `${STATES[e.state]}${e.build ? ` in build ${e.build}` : ""}` : "";
    const head = [e.by, new Date(e.at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }), did].filter((part) => part !== "").join(", ");
    return make("li", [make("small", head), ...(e.text ? [make("div", e.text, { className: "said" })] : [])]);
  });
  const text = make("textarea", [], { rows: 2, maxLength: 4000, placeholder: "Comment", className: "comment" });
  text.setAttribute("aria-label", `Comment on ${report.title}`);
  const send = button("Add comment", report.title, async () => {
    if (text.value.trim() !== "" && (await ask(`/api/reports/${report.number}`, { do: "comment", text: text.value }))) await showReports();
  });
  return [make("ul", lines, { className: "talk" }), text, make("div", send, { className: "buttons" })];
}

/** What would be public, before it is. Of players' reports only the words are chosen at first. */
function publishForm(report) {
  const title = make("input", [], { value: report.title, maxLength: 200, required: true });
  title.setAttribute("aria-label", "Title");
  const words = make("textarea", [], { value: report.words, rows: 8 });
  words.setAttribute("aria-label", "Words");
  const pictures = report.files.filter((f) => f.name.endsWith(".webp"));
  const others = report.files.filter((f) => !f.name.endsWith(".webp"));
  const choice = (text, there) => {
    const box = make("input", [], { type: "checkbox", checked: report.admin && there, disabled: !there });
    return [box, make("label", [box, text], { className: "choice" })];
  };
  const [picture, pictureLine] = choice("The picture of the screen", pictures.length > 0);
  const [details, detailsLine] = choice(["The phone, the place, what happened last", ...others.map((f) => f.name)].join(", "), report.details !== "" || others.length > 0);
  const shot = pictures.map((f) => make("img", [], { className: "shot", src: `/api/reports/${report.number}/${f.name}`, alt: "The picture that would be public" }));
  const show = () => shot.forEach((one) => (one.hidden = !picture.checked));
  picture.onchange = show;
  show();
  const who = report.admin ? "It says that it is from you." : `It says "from a player", not ${report.by}. Look for names in the words and the picture.`;
  const send = button("Publish on GitHub", report.title, async () => {
    if (await ask(`/api/reports/${report.number}`, { do: "publish", title: title.value, words: words.value, picture: picture.checked, details: details.checked })) await showReports();
  }, { main: true, sure: true });
  return make("div", [make("p", `Everybody can read this on GitHub. ${who} It counts as approved then.`), title, words, pictureLine, ...shot, detailsLine,
    make("div", [button("Cancel", report.title, listReports), send], { className: "buttons" })], { className: "publish" });
}

// ------------------------------------------------------------------ players

/** Who waits comes first, who is blocked last. */
const ORDER = ["waiting", "approved", "blocked"];
/** The player that stays open when the list is made again. */
let openPlayer = "";
const PLACES = { github: "GitHub", google: "Google", invite: "a code" };

async function showPlayers() {
  const got = await ask("/api/admin/players");
  if (!got) return;
  $("people").replaceChildren(...got.players.sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state)).map(playerLine));
  if (got.players.length === 0) $("people").append(make("li", "Nobody has signed in from the game yet."));
  $("key").textContent = got.key ? `Claude handles the reports with the key from ${new Date(got.key).toLocaleDateString()}.` : "Claude can't see the reports yet. With a key it can read them, comment, change their state and delete them (you can bring those back for 30 days). It can't publish, erase or see this page.";
  const act = (what) => async () => {
    const made = await ask("/api/admin/key", { do: what });
    if (!made) return;
    await showPlayers();
    if (made.key) $("key").replaceChildren("Save it as a network secret for this site in Claude's cloud environment. It isn't shown again:", make("span", made.key, { className: "code" }));
  };
  $("key-buttons").replaceChildren(button(got.key ? "Make a new one" : "Make a key", "Claude", act("make"), { sure: got.key !== null }), ...(got.key ? [button("End it", "Claude", act("end"), { sure: true })] : []));
}

const showCode = (name, code) => $("says").replaceChildren(`The code for ${name}, for one phone and a week. In the game: Settings, sign in.`, make("span", code, { className: "code" }));

/** One line for each. What can be done with them opens with a tap. */
function playerLine(player) {
  const from = PLACES[player.id.split("-")[0]] ?? "";
  const state = { waiting: "Waiting", approved: player.admin ? "You" : "Approved", blocked: "Blocked" }[player.state];
  const account = player.account !== player.name ? ` as ${player.account}` : "";
  const about = `Signed in with ${from}${account}, first here ${new Date(player.made).toLocaleDateString()}${player.tools ? ", has the dev tools" : ""}.`;
  const line = make("details", [make("summary", [make("span", player.name, { className: "who" }), make("small", state)]), make("p", about)], { open: player.id === openPlayer });
  line.ontoggle = () => {
    if (line.open) openPlayer = player.id;
    else if (openPlayer === player.id) openPlayer = "";
  };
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
  // Their game learns it with their next report, or when they sign in again.
  if (player.state === "approved" && !player.admin) buttons.append(player.tools ? button("Take dev tools away", player.name, act("no tools")) : button("Give dev tools", player.name, act("tools"), { sure: true }));
  if (player.state !== "waiting") buttons.append(button("Sign out phones", player.name, act("sign out"), { sure: true }));
  if (player.state !== "blocked" && !player.admin) buttons.append(button("Block", player.name, act("block"), { sure: true }));
  line.append(buttons);
  return make("li", line, { className: player.state });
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

// Only where he signed in: for everybody else opening this page asks the server nothing.
if (location.hash === "#in") {
  localStorage.setItem(SIGNED_IN, "yes");
  // So that the address to bookmark is the plain one.
  history.replaceState(null, "", "/");
}
if (localStorage.getItem(SIGNED_IN)) {
  $("enter").hidden = true;
  await show("reports");
}
