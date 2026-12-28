/* Free Lifetime Pass (/gift/ and /gift/<code>).
   GitHub Pages has no folder per code, so /gift/<code> is served by /404.html, which loads this
   same page in place and leaves window.location.pathname unchanged for the extension content script.
   Validate is public (apikey only). Redeem needs the signed-in user JWT from the same email OTP
   flow as /upgrade/. */
(function () {
  "use strict";

  var SUPABASE_URL = "https://wbobpjzkasbnkxbiiioe.supabase.co";
  var SUPABASE_ANON_KEY = "sb_publishable_nj-_J2qmR2VT45qqSesaTg_rvZcXr1j";
  var SUPABASE_JS = "/assets/vendor/supabase-js-2.103.0.esm.js";
  var GIFT_API = SUPABASE_URL + "/functions/v1/gift-redeem";
  var CODE_RE = /^[A-Za-z0-9_-]{16,128}$/;
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  var STORE = "https://chromewebstore.google.com/detail/illi-mouse-gesture-video/hocdlcekmbokkepblkopcefmenhnincg";

  var ERRORS = {
    invalid: {
      title: "This pass isn’t valid",
      lead: "Check the link, or ask for a new Free Lifetime Pass.",
    },
    revoked: {
      title: "This pass is no longer available",
      lead: "This Free Lifetime Pass was withdrawn. If you think that’s a mistake, email hey@illi.world.",
    },
    expired: {
      title: "This pass has expired",
      lead: "This Free Lifetime Pass is past its claim date. Ask for a new one if you still need it.",
    },
    exhausted: {
      title: "This pass has already been claimed",
      lead: "Each Free Lifetime Pass can be used once. If you already claimed it, sign in with the same email.",
    },
    unauthorized: {
      title: "Please sign in again",
      lead: "We couldn’t confirm your account. Sign in with your email and we’ll try the pass again.",
    },
    network: {
      title: "We couldn’t check this pass",
      lead: "Please refresh in a moment, or email hey@illi.world if it keeps happening.",
    },
  };

  var $ = function (id) {
    return document.getElementById(id);
  };
  var body = document.body;
  var giftCode = "";
  var validateReason = "";
  var redeeming = false;

  function codeFromPath() {
    var match = location.pathname.match(/^\/gift\/([A-Za-z0-9_-]{16,128})\/?$/);
    return match ? match[1] : "";
  }

  function showView(name) {
    body.setAttribute("data-view", name);
    document.querySelectorAll("[data-panel]").forEach(function (panel) {
      panel.hidden = panel.getAttribute("data-panel") !== name;
    });
  }

  function showError(reason) {
    var copy = ERRORS[reason] || ERRORS.invalid;
    $("errorTitle").textContent = copy.title;
    $("errorLead").textContent = copy.lead;
    showView("error");
  }

  function showSuccess() {
    showView("success");
  }

  function parseJson(res) {
    return res
      .json()
      .catch(function () {
        return {};
      })
      .then(function (data) {
        return { status: res.status, data: data || {} };
      });
  }

  function validatePass(code) {
    return fetch(GIFT_API + "?code=" + encodeURIComponent(code), {
      method: "GET",
      headers: { apikey: SUPABASE_ANON_KEY },
    }).then(parseJson);
  }

  function redeemPass(code, accessToken) {
    return fetch(GIFT_API, {
      method: "POST",
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: "Bearer " + accessToken,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ code: code }),
    }).then(parseJson);
  }

  var _sbClient = null;
  function getSupabase() {
    if (_sbClient) return Promise.resolve(_sbClient);
    return import(SUPABASE_JS).then(function (m) {
      _sbClient = m.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: "illi-web-auth" },
      });
      return _sbClient;
    });
  }
  function currentSession() {
    return getSupabase().then(function (sb) {
      return sb.auth.getSession().then(function (out) {
        return { sb: sb, session: out && out.data && out.data.session };
      });
    });
  }

  function tryRedeem() {
    if (!giftCode || redeeming) return Promise.resolve();
    redeeming = true;
    showView("redeeming");
    return currentSession()
      .then(function (cs) {
        var token = cs.session && cs.session.access_token;
        if (!token) {
          redeeming = false;
          showView("signin");
          ensureTurnstile();
          return null;
        }
        return redeemPass(giftCode, token);
      })
      .then(function (r) {
        if (!r) return;
        redeeming = false;
        if (r.status === 200 && r.data && r.data.ok) {
          showSuccess();
          return;
        }
        var reason = (r.data && r.data.reason) || (r.status === 401 ? "unauthorized" : "invalid");
        if (reason === "unauthorized") {
          showView("signin");
          ensureTurnstile();
          return;
        }
        showError(reason);
      })
      .catch(function () {
        redeeming = false;
        showError("network");
      });
  }

  function afterValidated(result) {
    var data = result.data || {};
    if (result.status !== 200) {
      showError("network");
      return;
    }
    if (data.valid === true) {
      validateReason = "";
      return currentSession().then(function (cs) {
        if (cs.session) return tryRedeem();
        showView("signin");
        ensureTurnstile();
      });
    }
    validateReason = data.reason || "invalid";
    if (validateReason === "exhausted") {
      return currentSession().then(function (cs) {
        if (cs.session) return tryRedeem();
        showError("exhausted");
        var help = $("errorHelp");
        help.innerHTML =
          '<button type="button" class="linklike" id="exhaustedSignIn">Already claimed this? Sign in</button> · <a href="mailto:hey@illi.world">hey@illi.world</a>';
        $("exhaustedSignIn").addEventListener("click", function () {
          showView("signin");
          ensureTurnstile();
        });
      });
    }
    showError(validateReason);
  }

  function startWithCode(code) {
    giftCode = code;
    showView("loading");
    return validatePass(code)
      .then(afterValidated)
      .catch(function () {
        showError("network");
      });
  }

  /* ---------- code entry on /gift/ ---------- */
  var codeForm = $("codeForm");
  if (codeForm) {
    codeForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var value = ($("codeInput").value || "").trim();
      var err = $("codeError");
      if (!CODE_RE.test(value)) {
        err.textContent = "Enter the full pass code from your gift link.";
        err.hidden = false;
        $("codeInput").setAttribute("aria-invalid", "true");
        $("codeInput").focus();
        return;
      }
      location.assign("/gift/" + encodeURIComponent(value));
    });
    $("codeInput").addEventListener("input", function () {
      $("codeError").hidden = true;
      $("codeInput").setAttribute("aria-invalid", "false");
    });
  }

  /* ---------- Turnstile, same /turnstile iframe contract as /upgrade/ ---------- */
  var TS_IN = "illi-auth",
    TS_OUT = "illi-turnstile",
    TS_V = 1;
  var TS_MIN_W = 300;
  var TS_SILENT_MS = 20000;
  var tsFrame = null,
    tsReady = false,
    tsTimer = null,
    captchaToken = "";
  var tsState = { phase: "checking", failures: 0, visible: false };
  var slot = $("turnstileSlot");
  var otpSubmit = $("otpSubmit");
  function setSubmitEnabled(on) {
    if (otpSubmit) otpSubmit.disabled = !on;
  }
  function tsRender() {
    if (!slot) return;
    var s = tsState;
    var v =
      s.phase === "passed" ? "ok" : s.phase === "checking" ? (s.visible ? "click" : "pending") : s.failures >= 2 ? "failed2" : "failed";
    if (slot.dataset.check !== v) slot.dataset.check = v;
  }
  function tsEvent(type, height) {
    var s = tsState;
    if (type === "retry") {
      s.phase = "checking";
      if (tsTimer) {
        clearTimeout(tsTimer);
        tsTimer = null;
      }
    } else if (type === "token") s.phase = "passed";
    else if (type === "error" || type === "timeout") {
      if (s.phase !== "failed") {
        s.phase = "failed";
        s.failures++;
      }
    } else if (type === "expired") {
      if (s.phase !== "failed") s.phase = "failed";
    } else if (type === "rendered") s.visible = height > 0;
    if (s.phase === "checking" && !s.visible) {
      if (!tsTimer)
        tsTimer = setTimeout(function () {
          tsTimer = null;
          captchaToken = "";
          setSubmitEnabled(false);
          tsEvent("timeout");
        }, TS_SILENT_MS);
    } else if (tsTimer) {
      clearTimeout(tsTimer);
      tsTimer = null;
    }
    tsRender();
  }
  function ensureTurnstile() {
    if (tsFrame || !$("tsFrameSlot")) return;
    var holder = $("tsFrameSlot");
    var iframe = document.createElement("iframe");
    iframe.id = "tsFrame";
    iframe.src = "/turnstile/?chromeless=1&action=web_signup&theme=light";
    iframe.title = "Security check";
    iframe.setAttribute("scrolling", "no");
    iframe.style.width = TS_MIN_W + "px";
    iframe.style.height = "0px";
    function post(type, extra) {
      var win = iframe.contentWindow;
      if (!win) return;
      var msg = { source: TS_IN, v: TS_V, type: type };
      if (extra) for (var k in extra) msg[k] = extra[k];
      win.postMessage(msg, location.origin);
    }
    window.addEventListener("message", function (e) {
      if (e.origin !== location.origin) return;
      if (e.source !== iframe.contentWindow) return;
      var d = e.data;
      if (!d || d.source !== TS_OUT || d.v !== TS_V) return;
      if (d.type === "ready") tsReady = true;
      else if (d.type === "rendered") {
        iframe.style.width = Math.max(TS_MIN_W, typeof d.width === "number" && isFinite(d.width) ? Math.ceil(d.width) : 0) + "px";
        if (typeof d.height === "number" && isFinite(d.height)) {
          var h = Math.max(0, Math.ceil(d.height));
          iframe.style.height = h + "px";
          tsEvent("rendered", h);
        }
      } else if (d.type === "token") {
        if (typeof d.token === "string") {
          captchaToken = d.token;
          setSubmitEnabled(true);
          tsEvent("token");
        }
      } else if (d.type === "expired" || d.type === "error" || d.type === "timeout") {
        captchaToken = "";
        setSubmitEnabled(false);
        tsEvent(d.type);
      }
    });
    iframe.addEventListener("load", function () {
      post("init", { theme: "light", action: "web_signup", chromeless: true });
    });
    holder.appendChild(iframe);
    tsFrame = {
      reset: function () {
        post("reset");
        tsEvent("retry");
      },
      retry: function () {
        if (!tsReady) iframe.src = iframe.src;
        else post("reset");
        tsEvent("retry");
      },
    };
    tsEvent("retry");
  }
  function resetTurnstile() {
    captchaToken = "";
    setSubmitEnabled(false);
    if (tsFrame) tsFrame.reset();
  }
  if ($("checkRetry")) {
    $("checkRetry").addEventListener("click", function () {
      captchaToken = "";
      setSubmitEnabled(false);
      if (tsFrame) tsFrame.retry();
    });
  }

  /* ---------- email OTP, same supabase-js calls as /upgrade/ ---------- */
  var otpEmail = $("otpEmail"),
    otpCode = $("otpCode"),
    otpVerify = $("otpVerify"),
    otpEmailStep = $("otpEmailStep"),
    otpCodeStep = $("otpCodeStep"),
    otpEmailError = $("otpEmailError"),
    otpCodeError = $("otpCodeError"),
    otpEmailEcho = $("otpEmailEcho"),
    otpLinks = $("otpLinks");
  var otpEmailValue = "",
    otpBusy = false;
  function showErr(el, field, m) {
    if (!el || !field) return;
    el.textContent = m || "";
    el.hidden = !m;
    field.setAttribute("aria-invalid", m ? "true" : "false");
  }
  function showEmailErr(m) {
    showErr(otpEmailError, otpEmail, m);
  }
  function showCodeErr(m) {
    showErr(otpCodeError, otpCode, m);
  }
  function goCodeStep() {
    otpEmailStep.hidden = true;
    otpCodeStep.hidden = false;
    otpSubmit.hidden = true;
    otpVerify.hidden = false;
    otpLinks.hidden = false;
    otpEmailEcho.textContent = otpEmailValue;
    otpCode.value = "";
    setTimeout(function () {
      try {
        otpCode.focus();
      } catch (e) {}
    }, 60);
  }
  function goEmailStep() {
    otpCodeStep.hidden = true;
    otpEmailStep.hidden = false;
    otpVerify.hidden = true;
    otpLinks.hidden = true;
    otpSubmit.hidden = false;
    showCodeErr("");
    setTimeout(function () {
      try {
        otpEmail.focus();
        otpEmail.select();
      } catch (e) {}
    }, 60);
    resetTurnstile();
  }
  function sendOtp() {
    if (otpBusy) return;
    var email = (otpEmail.value || "").trim();
    if (!EMAIL_RE.test(email)) {
      showEmailErr("Enter a valid email address.");
      otpEmail.focus();
      return;
    }
    if (!captchaToken) {
      showEmailErr("Just a moment, finishing the security check.");
      return;
    }
    showEmailErr("");
    otpBusy = true;
    setSubmitEnabled(false);
    var prev = otpSubmit.textContent;
    otpSubmit.textContent = "Sending…";
    getSupabase()
      .then(function (sb) {
        return sb.auth.signInWithOtp({ email: email, options: { captchaToken: captchaToken } });
      })
      .then(function (out) {
        otpBusy = false;
        otpSubmit.textContent = prev || "Continue";
        captchaToken = "";
        if (out && out.error) {
          showEmailErr("Something went wrong. Try again.");
          resetTurnstile();
          return;
        }
        otpEmailValue = email;
        goCodeStep();
        if (tsFrame) tsFrame.reset();
      })
      .catch(function () {
        otpBusy = false;
        otpSubmit.textContent = prev || "Continue";
        showEmailErr("Something went wrong. Try again.");
        resetTurnstile();
      });
  }
  function verifyOtp() {
    if (otpBusy) return;
    var code = (otpCode.value || "").trim();
    if (!/^\d{6}$/.test(code)) {
      showCodeErr("Invalid code. Try again.");
      otpCode.focus();
      return;
    }
    showCodeErr("");
    otpBusy = true;
    var prev = otpVerify.textContent;
    otpVerify.disabled = true;
    otpVerify.textContent = "Verifying…";
    getSupabase()
      .then(function (sb) {
        return sb.auth.verifyOtp({ email: otpEmailValue, token: code, type: "email" });
      })
      .then(function (out) {
        otpBusy = false;
        otpVerify.disabled = false;
        otpVerify.textContent = prev || "Verify";
        if (out && out.error) {
          showCodeErr("Invalid code. Try again.");
          otpCode.focus();
          otpCode.select();
          return;
        }
        if (!(out && out.data && out.data.session)) {
          showCodeErr("Something went wrong. Try again.");
          return;
        }
        tryRedeem();
      })
      .catch(function () {
        otpBusy = false;
        otpVerify.disabled = false;
        otpVerify.textContent = prev || "Verify";
        showCodeErr("Something went wrong. Try again.");
      });
  }
  function resendOtp() {
    var email = otpEmailValue;
    if (!email) {
      goEmailStep();
      return;
    }
    if (!captchaToken) {
      showCodeErr("Just a moment, finishing the security check.");
      return;
    }
    showCodeErr("");
    getSupabase()
      .then(function (sb) {
        return sb.auth.signInWithOtp({ email: email, options: { captchaToken: captchaToken } });
      })
      .then(function (out) {
        captchaToken = "";
        resetTurnstile();
        if (out && out.error) showCodeErr("Could not resend. Try again.");
      })
      .catch(function () {
        showCodeErr("Could not resend. Try again.");
        resetTurnstile();
      });
  }
  if ($("otpForm")) {
    $("otpForm").addEventListener("submit", function (e) {
      e.preventDefault();
      if (!otpCodeStep.hidden) verifyOtp();
      else sendOtp();
    });
    $("otpDiff").addEventListener("click", goEmailStep);
    $("otpResend").addEventListener("click", resendOtp);
    otpEmail.addEventListener("input", function () {
      showEmailErr("");
    });
    otpCode.addEventListener("input", function () {
      otpCode.value = otpCode.value.replace(/\D/g, "").slice(0, 6);
      showCodeErr("");
    });
  }

  var pathCode = codeFromPath();
  if (pathCode) startWithCode(pathCode);
  else if (/^\/gift\/?$/.test(location.pathname)) showView("enter");
  else showError("invalid");

  window.ILLI_GIFT = {
    codeFromPath: codeFromPath,
    store: STORE,
  };
})();
