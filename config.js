// Dashboard settings. This is the only file you need to touch to switch on two-way responses.
window.DASHBOARD_CONFIG = {
  // Paste your Google Apps Script web app URL here (see README → "Turn on client responses").
  // While it's empty, the dashboard runs in preview mode: approvals and messages are saved
  // only in the browser they were made in.
  responsesEndpoint: "https://script.google.com/macros/s/AKfycbycoa43hupylFuGMaTvDnVUZ_hvQ-n8-6FyftLqv-2J3JRGOdfDQW5KY2-CS51skg8A/exec",

  // How often (in seconds) the dashboard checks for new responses while it's open.
  refreshSeconds: 60
};
