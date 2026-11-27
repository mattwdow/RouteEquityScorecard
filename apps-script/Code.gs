/**
 * ETS Weekday Productivity and Route Equity Ledger — Google Apps Script Backend
 *
 * Setup:
 * 1. Import docs/boardings_equity_alignment_full.csv into your Google Sheet.
 * 2. Open Extensions -> Apps Script.
 * 3. Paste this file into Code.gs.
 * 4. Add an HTML file named "Index" and paste apps-script/Index.html into it.
 * 5. Click Deploy -> New deployment -> Web app.
 */

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Weekday Bus Productivity and Route Equity')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function getSheetData() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  // Looks for a tab named 'boardings_equity_alignment_full' or 'boardings_equity_alignment', else uses the first sheet
  var sheet =
    ss.getSheetByName('boardings_equity_alignment_full') ||
    ss.getSheetByName('boardings_equity_alignment') ||
    ss.getSheets()[0];

  var values = sheet.getDataRange().getValues();
  if (!values || values.length < 2) {
    throw new Error('Sheet is empty or missing header row.');
  }

  var headers = values[0].map(function (h) {
    return String(h).trim();
  });

  var numCols = {
    composite_score: true,
    cimd_vuln_score: true,
    pillar_1_vulnerability: true,
    pillar_2_temporal: true,
    pillar_3_monopoly: true,
    pillar_4_opportunity: true,
    weekday_boardings: true,
    weekday_service_hours: true,
    weekday_bd_per_hr: true,
    peak_boardings: true,
    peak_service_hours: true,
    peak_bd_per_hr: true,
    off_peak_boardings: true,
    off_peak_service_hours: true,
    off_peak_bd_per_hr: true,
    peak_headway_min: true,
    off_peak_headway_min: true,
    cimd_econ: true,
    cimd_res: true,
    cimd_eth: true,
    cimd_sit: true
  };

  var boolCols = {
    is_regional: true,
    is_high_equity_grade: true,
    is_always_high_equity: true,
    below_standard_any: true
  };

  var routes = [];
  var totalBoardings = 0;

  for (var i = 1; i < values.length; i++) {
    var row = values[i];
    if (!row[0] && row[0] !== 0) continue;

    var rec = {};
    for (var j = 0; j < headers.length; j++) {
      var key = headers[j];
      var val = row[j];

      if (val === '' || val === null || val === undefined) {
        rec[key] = null;
      } else if (boolCols[key]) {
        rec[key] = val === true || String(val).toLowerCase() === 'true';
      } else if (numCols[key]) {
        var n = Number(val);
        rec[key] = isNaN(n) ? null : n;
      } else {
        rec[key] = String(val).trim();
      }
    }

    // Reconstruct cimd_dims object for the 4 CIMD Criteria checkboxes
    rec.cimd_dims = {
      econ: rec.cimd_econ !== null ? rec.cimd_econ : rec.pillar_1_vulnerability,
      res: rec.cimd_res !== null ? rec.cimd_res : rec.pillar_1_vulnerability,
      eth: rec.cimd_eth !== null ? rec.cimd_eth : rec.pillar_1_vulnerability,
      sit: rec.cimd_sit !== null ? rec.cimd_sit : rec.pillar_1_vulnerability
    };

    if (!rec.norm_route_id && rec.route_id) {
      rec.norm_route_id = String(rec.route_id).replace(/^0+/, '') || '0';
    }
    if (rec.weekday_boardings) {
      totalBoardings += rec.weekday_boardings;
    }

    routes.push(rec);
  }

  return {
    metadata: {
      total_routes: routes.length,
      total_weekday_boardings: Math.round(totalBoardings * 10) / 10
    },
    routes: routes
  };
}
