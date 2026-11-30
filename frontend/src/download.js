import axios from 'axios';

// Download an Excel export from the backend (needs the login token, so a plain link will not work).
export async function downloadExport(apiUrl, type, params = {}) {
  let res;
  try {
    res = await axios.get(`${apiUrl}/api/export/${type}`, { params, responseType: 'blob' });
  } catch (err) {
    // With responseType blob the error body is a Blob: read the message out of it
    let message = err.message;
    try { message = JSON.parse(await err.response.data.text()).error || message; } catch (e) { /* keep default */ }
    throw new Error(message);
  }
  const disposition = res.headers['content-disposition'] || '';
  const match = disposition.match(/filename="([^"]+)"/);
  const filename = match ? match[1] : `bismi-${type}.xlsx`;

  const url = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
