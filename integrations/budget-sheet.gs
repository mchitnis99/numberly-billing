/** @OnlyCurrentDoc */
// Lets the billing app read the "Budget 2027" and "2026 Actuals" tabs. It cannot change anything.

function doGet(e) {
  var key = PropertiesService.getScriptProperties().getProperty('KEY');
  var out;
  if (!key || e.parameter.key !== key) {
    out = { error: 'Not allowed' };
  } else {
    var book = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = book.getSheetByName('Budget 2027');
    var prior = book.getSheetByName('2026 Actuals');
    out = sheet ? { rows: sheet.getDataRange().getDisplayValues() } : { error: 'No tab named Budget 2027' };
    if (sheet && prior) out.prior = prior.getDataRange().getDisplayValues();
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

// Run once from the editor. It makes the key and shows it in the log.
function makeKey() {
  var key = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  PropertiesService.getScriptProperties().setProperty('KEY', key);
  Logger.log(key);
}
