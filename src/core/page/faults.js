// Watches for the page's own uncaught errors from the start of the page, and keeps them in window.__selvedgeFaults for edge/agent.js to send.
(function () {
  var faults = (window.__selvedgeFaults = window.__selvedgeFaults || []);
  function heard(event) {
    var message = String((event && (event.message || (event.reason && event.reason.message) || event.reason)) || "Script error").slice(0, 300);
    faults.push({ path: location.pathname, message: message, from: String((event && (event.filename || (event.reason && event.reason.stack))) || "") });
    if (faults.length > 10) faults.shift();
  }
  if (!window.__selvedgeCapture) {
    window.__selvedgeCapture = 1;
    addEventListener("error", heard);
    addEventListener("unhandledrejection", heard);
  }
})();
