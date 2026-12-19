// The only script of the app, served as /app.js (CSP: script-src 'self', no inline scripts).
// Copy buttons: <button data-copy="<id of a field>" data-done="<text after copying>">.
// Without JavaScript the field is still there to select and copy by hand.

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
`;
