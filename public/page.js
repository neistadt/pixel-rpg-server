const $ = (id) => document.getElementById(id);

async function ask(body) {
  $("says").textContent = "";
  try {
    const answer = await fetch("/api/admin/players", body && { method: "POST", body: JSON.stringify(body) });
    const data = await answer.json().catch(() => ({}));
    if (answer.ok) return data;
    if (answer.status === 401) $("enter").hidden = false;
    $("says").textContent = answer.status === 429 ? "Too many tries. Wait a minute" : data.error ?? `The server answered ${answer.status}`;
  } catch {
    $("says").textContent = "No connection";
  }
  return null;
}

async function show() {
  const got = await ask();
  if (!got) return;
  // Who waits comes first.
  const sorted = [...got.players].sort((a, b) => (b.state === "waiting") - (a.state === "waiting"));
  $("players").replaceChildren(...sorted.map(row));
  if (sorted.length === 0) $("says").textContent = "Nobody has signed in from the game yet.";
}

function row(player) {
  const line = document.createElement("li");
  line.className = player.state;
  const who = document.createElement("div");
  who.textContent = player.name;
  const more = document.createElement("small");
  more.textContent = `${{ waiting: "Waiting for you", approved: "Approved", blocked: "Blocked" }[player.state]}, first here ${new Date(player.made).toLocaleDateString()}`;
  who.append(more);
  const buttons = document.createElement("div");
  buttons.className = "buttons";
  if (player.state !== "approved") buttons.append(button(player, "Approve", "approve"));
  if (player.state !== "waiting") buttons.append(button(player, "Sign out phones", "sign out", true));
  if (player.state !== "blocked" && !player.admin) buttons.append(button(player, "Block", "block", true));
  line.append(who, buttons);
  return line;
}

/** With `sure` only a second tap does it. */
function button(player, title, what, sure = false) {
  const made = document.createElement("button");
  made.textContent = title;
  made.setAttribute("aria-label", `${title}: ${player.name}`);
  if (what === "approve") made.className = "main";
  let asked = !sure;
  made.onclick = async () => {
    if (!asked) {
      asked = true;
      made.textContent = "Sure?";
      setTimeout(() => ((asked = false), (made.textContent = title)), 4000);
    } else if (await ask({ id: player.id, do: what })) {
      await show();
    }
  };
  return made;
}

// Only right after signing in: just opening this page asks the server nothing.
if (location.hash === "#players") {
  $("enter").hidden = true;
  await show();
}
