// The only script of the app, served as /app.js (CSP: script-src 'self', no inline scripts).
// Copy buttons: <button data-copy="<id of a field>" data-done="<text after copying>">.
// Without JavaScript the field is still there to select and copy by hand.
// Invite form: the role list shows the chosen app's own roles only (options with data-app); without
// JavaScript every role shows and the server refuses one the app does not have.

export const APP_JS = `document.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-copy]");
  if (!button) return;
  const field = document.getElementById(button.dataset.copy);
  if (!field) return;
  try {
    await navigator.clipboard.writeText(field.value);
    button.textContent = button.dataset.done;
  } catch {
    field.focus();
    field.select();
  }
});
function showAppRoles() {
  const app = document.getElementById("app");
  const role = document.getElementById("role");
  if (!app || !role) return;
  for (const group of role.querySelectorAll("optgroup[data-app]")) {
    const mine = group.dataset.app === app.value;
    group.hidden = !mine;
    group.disabled = !mine;
  }
  const chosen = role.selectedOptions[0];
  if (chosen && (chosen.disabled || chosen.parentElement.disabled)) role.value = "viewer";
}
document.addEventListener("change", (event) => { if (event.target.id === "app") showAppRoles(); });
document.addEventListener("DOMContentLoaded", showAppRoles);
`;
