/*!
 * AI-HAS embeddable chat widget.
 * Usage on any page:
 *   <script src="https://YOUR-AIHAS-HOST/widget.js" defer></script>
 * Optional: data-position="left" on the script tag.
 */
(function () {
  var script = document.currentScript;
  var origin = new URL(script.src).origin;
  var left = script.getAttribute("data-position") === "left";
  var side = left ? "left" : "right";

  var btn = document.createElement("button");
  btn.setAttribute("aria-label", "Open IT helpdesk chat");
  btn.textContent = "✿";
  btn.style.cssText =
    "position:fixed;bottom:20px;" + side + ":20px;z-index:2147483646;width:60px;height:60px;border-radius:50%;border:0;cursor:pointer;" +
    "font-size:28px;color:#3d1f1f;box-shadow:0 6px 20px rgba(0,0,0,.2);background:linear-gradient(135deg,#DE7272,#FFCA88 55%,#FFF6A9);";

  var frame = document.createElement("iframe");
  frame.src = origin + "/widget";
  frame.title = "IT helpdesk chat";
  frame.style.cssText =
    "position:fixed;bottom:92px;" + side + ":20px;z-index:2147483647;width:min(400px,calc(100vw - 40px));height:min(620px,calc(100vh - 120px));" +
    "border:2px solid #f6dcc4;border-radius:24px;box-shadow:0 12px 40px rgba(0,0,0,.25);background:#fffaf0;display:none;";

  btn.addEventListener("click", function () {
    var open = frame.style.display === "none";
    frame.style.display = open ? "block" : "none";
    btn.textContent = open ? "✕" : "✿";
  });

  document.body.appendChild(frame);
  document.body.appendChild(btn);
})();
