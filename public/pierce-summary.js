async function request(action, payload) {
  const response = await fetch("/web-summary/" + action, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload)
  });
  return response.json();
}

export function installSummaryControls(home) {
  const panel = document.createElement("section");
  panel.className = "pierce-summary";
  panel.innerHTML = `
    <details hidden data-review>
      <summary>Review and save a private career summary</summary>
      <p>Saving is optional. Pierce keeps the details below until you delete them. You can email your recap without saving.</p>
      <dl></dl>
      <form data-save>
        <label>Career direction<input name="career_direction" required maxlength="280"></label>
        <label>Main challenge<input name="challenge" required maxlength="280"></label>
        <small>Leave out names, contact details and links.</small>
        <label><input type="checkbox" required name="consent"> I agree to have Pierce save this summary.</label>
        <button>Save summary</button>
      </form>
    </details>
    <p role="status" data-result></p>
    <code></code>
    <div hidden data-backup>
      <p>Keep a backup on a private device. Anyone with the key can delete this summary. Pierce cannot replace both lost codes.</p>
      <a download="pierce-recovery-key.txt">Download recovery key</a>
      <details><summary>Show recovery key</summary><code></code></details>
    </div>
    <details data-remove>
      <summary>Delete a saved career summary</summary>
      <details>
        <summary>Lost your deletion code?</summary>
        <p>Open your saved Pierce recovery file and paste the key below. Your browser restores the code locally. If you lost both, Pierce cannot identify your anonymous summary by email.</p>
        <label>Recovery key<input autocomplete="off" maxlength="64"></label>
        <button type="button">Restore deletion code</button>
        <p role="status"></p>
      </details>
      <form>
        <label>Private deletion code<input required autocomplete="off" name="code" pattern="[a-f0-9]{64}" maxlength="64"></label>
        <label><input type="checkbox" required> Permanently delete this saved summary.</label>
        <button>Delete summary</button>
      </form>
      <p role="status"></p>
    </details>`;
  home.querySelector("footer").before(panel);
  const review = panel.querySelector("[data-review]");
  const save = review.querySelector("form");
  const result = panel.querySelector("[data-result]");
  const code = panel.querySelector("code");
  const remove = panel.querySelector("[data-remove]");
  const backup = panel.querySelector("[data-backup]");
  const restore = remove.querySelector("details");
  const deletionStatus = remove.querySelector(":scope > p");
  function clearBackup() {
    const link = backup.querySelector("a");
    if (link.hasAttribute("href")) URL.revokeObjectURL(link.href);
    link.removeAttribute("href");
    backup.hidden = true;
    backup.querySelector("details").open = false;
    backup.querySelector("code").textContent = "";
    restore.querySelector("input").value = "";
    restore.querySelector("p").textContent = "";
    restore.open = false;
  }
  restore.querySelector("button").addEventListener("click", async () => {
    const key = restore.querySelector("input").value.trim();
    const status = restore.querySelector("p");
    const form = remove.querySelector("form");
    form.reset();
    if (!/^[a-f0-9]{64}$/.test(key)) {
      status.textContent = "Enter the 64 characters from your recovery file.";
      return;
    }
    const bytes = new TextEncoder().encode("delete-web-summary:" + key);
    const hash = await crypto.subtle.digest("SHA-256", bytes);
    form.elements.code.value = Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, "0")).join("");
    restore.querySelector("input").value = "";
    status.textContent = "Code filled below. Check the box only if you want to delete the summary.";
  });
  let current;

  save.addEventListener("submit", async event => {
    event.preventDefault();
    const id = current;
    if (!id) return;
    const button = save.querySelector("button");
    button.disabled = true;
    try {
      const data = await request("save", {
        delivery_id: id, summary_consent: save.elements.consent.checked,
        career_direction: save.elements.career_direction.value, challenge: save.elements.challenge.value
      });
      if (current !== undefined && id !== current) return;
      if (!data.deletion_code) throw Error();
      result.textContent = (data.ok ? "Summary saved." : "A summary already exists. Changes were not saved.") +
        " Copy this private deletion code now and keep it safe. You need it to delete the summary.";
      code.textContent = data.deletion_code;
      clearBackup();
      if (data.recovery_key) {
        backup.querySelector("code").textContent = data.recovery_key;
        backup.querySelector("a").href = URL.createObjectURL(new Blob([data.recovery_key], { type: "text/plain" }));
        backup.hidden = false;
      }
      review.hidden = true;
      save.reset();
    } catch {
      result.textContent = "Could not save. Check both fields, remove contact details or links, and try again before emailing.";
    } finally { button.disabled = false; }
  });
  remove.querySelector("form").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.target;
    const value = form.elements.code.value;
    const status = deletionStatus;
    try {
      const data = await request("delete", { deletion_code: value, confirmation: "DELETE" });
      if (!data.ok) throw Error();
      status.textContent = "Saved summary deleted. This does not remove previously sent email.";
      form.reset();
      if (code.textContent === value) {
        code.textContent = result.textContent = "";
        clearBackup();
      }
      restore.querySelector("p").textContent = "";
    } catch { status.textContent = "Could not delete the summary. Check your code and retry."; }
  });

  return async id => {
    current = id;
    review.hidden = true;
    review.open = false;
    save.reset();
    const list = review.querySelector("dl");
    list.replaceChildren();
    if (id === null || id) {
      result.textContent = code.textContent = "";
      remove.querySelector("form").reset();
      clearBackup();
      deletionStatus.textContent = "";
      remove.open = false;
    }
    if (!id) return;
    try {
      const { preview } = await request("preview", { delivery_id: id });
      if (current !== id || !preview?.goal || !preview?.next_step) return;
      for (const [name, value] of [["Goal", preview.goal], ["Strength", preview.strengths],
        ["Resource", preview.recommended_resource], ["Next step", preview.next_step]]) {
        const term = document.createElement("dt");
        const detail = document.createElement("dd");
        term.textContent = name;
        detail.textContent = value || "None recorded";
        list.append(term, detail);
      }
      review.hidden = false;
    } catch { /* Email stays available if storage is unavailable. */ }
  };
}
