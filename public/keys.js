const $ = (id) => document.getElementById(id);
// Only in this page's memory: closing it locks it again.
let admin = "";

async function ask(method, body) {
  $("says").textContent = "";
  try {
    const answer = await fetch("/api/admin/keys", { method, headers: { Authorization: `Bearer ${admin}` }, body: body && JSON.stringify(body) });
    const data = await answer.json().catch(() => ({}));
    if (answer.ok) return data;
    $("says").textContent = answer.status === 429 ? "Too many tries. Wait a minute" : data.error ?? `The server answered ${answer.status}`;
  } catch {
    $("says").textContent = "No connection";
  }
  return null;
}

async function show() {
  const got = await ask("GET");
  if (!got) return false;
  $("players").replaceChildren(...got.players.toReversed().map(row));
  if (got.players.length === 0) $("players").textContent = "Nobody has a key yet.";
  return true;
}

function row(player) {
  const line = document.createElement("li");
  const who = document.createElement("div");
  who.textContent = player.name;
  const made = document.createElement("small");
  made.textContent = `${player.revoked ? "Revoked, made" : "Made"} ${new Date(player.made).toLocaleDateString()}`;
  who.append(made);
  line.append(who);
  if (player.revoked) {
    line.className = "revoked";
    return line;
  }
  const revoke = document.createElement("button");
  revoke.textContent = "Revoke";
  revoke.setAttribute("aria-label", `Revoke the key of ${player.name}`);
  revoke.onclick = async () => {
    // A second tap does it.
    if (revoke.textContent === "Revoke") {
      revoke.textContent = "Sure?";
      setTimeout(() => (revoke.textContent = "Revoke"), 4000);
    } else if (await ask("DELETE", { id: player.id })) {
      await show();
    }
  };
  line.append(revoke);
  return line;
}

$("enter").onsubmit = async (event) => {
  event.preventDefault();
  admin = $("admin").value.trim();
  if (await show()) {
    $("enter").hidden = true;
    $("inside").hidden = false;
  }
};

$("make").onsubmit = async (event) => {
  event.preventDefault();
  const got = await ask("POST", { name: $("name").value });
  if (!got) return;
  $("who").textContent = got.player.name;
  $("key").textContent = got.key;
  $("copy").textContent = "Copy";
  $("made").hidden = false;
  $("name").value = "";
  await show();
};

$("copy").onclick = async () => {
  await navigator.clipboard.writeText($("key").textContent);
  $("copy").textContent = "Copied";
};
