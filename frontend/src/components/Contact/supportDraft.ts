export function supportDraft(form: HTMLFormElement) {
  const fields = new FormData(form);
  const body = `From: ${fields.get('name')} <${fields.get('email')}>\r\n\r\n${fields.get('message')}`;
  return 'mailto:ops@ibvap.gov.in?subject=BorderGuard%20AI%20support&body=' + encodeURIComponent(body);
}
