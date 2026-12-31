/** @OnlyCurrentDoc */
// Lets the billing app read the "Budget 2027" tab. It cannot change anything.

function doGet(e) {
  var key = PropertiesService.getScriptProperties().getProperty('KEY');
  var out;
  if (!key || e.parameter.key !== key) {
    out = { error: 'Not allowed' };
  } else {
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Budget 2027');
    out = sheet ? { rows: sheet.getDataRange().getDisplayValues() } : { error: 'No tab named Budget 2027' };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

// Run once from the editor. It makes the key and shows it in the log.
function makeKey() {
  var key = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  PropertiesService.getScriptProperties().setProperty('KEY', key);
  Logger.log(key);
}
