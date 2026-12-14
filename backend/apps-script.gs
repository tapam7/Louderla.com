/**
 * Louder Growth Dashboard: responses backend (Google Apps Script).
 *
 * Stores every client approval, change request, comment and file in a Google Sheet
 * (and uploaded files in a Drive folder), and serves them back to the dashboard.
 *
 * Setup (about 5 minutes; full steps in README.md):
 *   1. Create a Google Sheet → Extensions → Apps Script → paste this whole file.
 *   2. Optional: set NOTIFY_EMAIL below to get a short email whenever the client responds.
 *   3. Deploy → New deployment → type "Web app" → Execute as "Me" → Who has access "Anyone".
 *   4. Copy the Web app URL into config.js → responsesEndpoint.
 */

const SHEET_ID = '';              // the Google Sheet's id; leave empty when this script is opened from the Sheet itself
const SHEET_NAME = 'Responses';
const UPLOAD_FOLDER_NAME = 'Louder Dashboard Uploads';
const NOTIFY_EMAIL = '';          // e.g. 'you@example.com': leave empty for no emails
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const HEADERS = ['id', 'timestamp', 'taskId', 'action', 'name', 'message', 'link', 'fileName', 'fileUrl', 'meta'];
// resolve / reopen mark a design-review comment as done (meta.ref = the comment's id).
const ALLOWED_ACTIONS = ['approve', 'changes', 'input', 'message', 'resolve', 'reopen'];

function getSheet_() {
  const ss = SHEET_ID ? SpreadsheetApp.openById(SHEET_ID) : SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(SHEET_NAME);
  if (!sh && ss.getSheets().length === 1 && ss.getSheets()[0].getLastRow() <= 1) {
    sh = ss.getSheets()[0];   // a fresh Sheet: use its only tab
    sh.setName(SHEET_NAME);
  }
  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME);
    sh.appendRow(HEADERS);
    sh.setFrozenRows(1);
  } else if (sh.getLastColumn() < HEADERS.length) {
    // Sheets made by an older version of this script: add the new header cells.
    sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
  }
  return sh;
}

function getFolder_() {
  const it = DriveApp.getFoldersByName(UPLOAD_FOLDER_NAME);
  return it.hasNext() ? it.next() : DriveApp.createFolder(UPLOAD_FOLDER_NAME);
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function clip_(v, n) {
  return String(v == null ? '' : v).slice(0, n);
}

/** GET → all responses (the dashboard reads these to show approvals and comments). */
function doGet() {
  const values = getSheet_().getDataRange().getValues();
  const head = values.shift() || HEADERS;
  const responses = values.map(function (row) {
    const o = {};
    head.forEach(function (h, i) {
      o[h] = row[i] instanceof Date ? row[i].toISOString() : row[i];
    });
    return o;
  });
  return json_({ ok: true, responses: responses });
}

/** POST → save one response. */
function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const d = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const action = ALLOWED_ACTIONS.indexOf(d.action) >= 0 ? d.action : 'message';

    let fileUrl = '';
    let fileName = clip_(d.fileName, 200);
    if (d.file && d.file.data) {
      const bytes = Utilities.base64Decode(d.file.data);
      if (bytes.length <= MAX_FILE_BYTES) {
        const blob = Utilities.newBlob(bytes, d.file.type || 'application/octet-stream', clip_(d.file.name || 'upload', 200));
        const file = getFolder_().createFile(blob);
        // Design-review screenshots: anyone with the link can view, so they show inline on the dashboard.
        if (/^LA-/.test(String(d.taskId)) && /^image\//.test(blob.getContentType())) {
          file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
        }
        fileUrl = file.getUrl();
        fileName = file.getName();
      }
    }

    const row = {
      id: clip_(d.id || Utilities.getUuid(), 64),
      timestamp: new Date().toISOString(),
      taskId: clip_(d.taskId || 'GENERAL', 40),
      action: action,
      name: clip_(d.name || 'Client', 80),
      message: clip_(d.message, 5000),
      link: /^https?:\/\//i.test(d.link || '') ? clip_(d.link, 1000) : '',
      fileName: fileName,
      fileUrl: fileUrl,
      // Design-review details: pin position, device, page name, resolved comment id.
      meta: clip_(typeof d.meta === 'string' ? d.meta : JSON.stringify(d.meta || {}), 2000)
    };
    // Prefix cells that a spreadsheet would treat as formulas.
    getSheet_().appendRow(HEADERS.map(function (h) {
      const v = String(row[h]);
      return /^[=+\-@]/.test(v) ? "'" + v : v;
    }));

    if (NOTIFY_EMAIL && action !== 'resolve' && action !== 'reopen') {
      const labels = { approve: 'approved', changes: 'requested changes on', input: 'sent something for', message: 'commented on' };
      MailApp.sendEmail(NOTIFY_EMAIL,
        'Dashboard: ' + row.name + ' ' + labels[action] + ' ' + row.taskId,
        [row.message, row.link, fileUrl].filter(String).join('\n\n') || '(no message)');
    }
    return json_({ ok: true, id: row.id });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}
