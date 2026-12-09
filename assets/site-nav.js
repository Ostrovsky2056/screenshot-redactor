(() => {
  const localHost = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  if (!localHost || !location.pathname.startsWith("/screenshot-redactor/")) return;

  for (const link of document.querySelectorAll("a[data-lab-path]")) {
    link.href = link.dataset.labPath;
  }
})();
