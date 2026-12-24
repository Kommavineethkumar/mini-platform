// The common consent tools, by their own marks (Labs, `labsNotices`; docs/design/cookie-notices.md). Written for Mini from the tools'
// public markup. A mark only says where to look: the button's label is still read, and one that says yes or asks for money is never pressed.
//   box: the notice itself · no: its "no" · more: the way to its settings · panel: the settings, where they are another box
//   save: saves the switches · again: the site's own way to bring its notice back · root: an open shadow root · frame: a frame of the same site
[
  { name: "onetrust", box: "#onetrust-banner-sdk", no: "#onetrust-reject-all-handler", more: "#onetrust-pc-btn-handler", panel: "#onetrust-pc-sdk", panelNo: ".ot-pc-refuse-all-handler", save: ".save-preference-btn-handler", again: ".ot-floating-button__open,#ot-sdk-btn,.ot-sdk-show-settings" },
  { name: "cookiebot", box: "#CybotCookiebotDialog", no: "#CybotCookiebotDialogBodyButtonDecline,#CybotCookiebotDialogBodyLevelButtonLevelOptinDeclineAll", more: "#CybotCookiebotDialogBodyLevelButtonCustomize", save: "#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowallSelection", again: "#CookiebotWidget button" },
  { name: "usercentrics", root: "#usercentrics-root", box: "[data-testid=uc-default-wall],[data-testid=uc-container],[data-testid=uc-default-banner]", no: "[data-testid=uc-deny-all-button]", more: "[data-testid=uc-customize-anchor],[data-testid=uc-more-button]", save: "[data-testid=uc-save-button]", again: "[data-testid=uc-privacy-button]" },
  { name: "usercentrics", root: "#usercentrics-cmp-ui", box: "[role=dialog],dialog,#uc-main-dialog", no: "button#deny", more: "button#more", save: "button#save", again: "#uc-main-button" },
  { name: "didomi", box: "#didomi-notice,#didomi-popup,.didomi-popup-container", no: "#didomi-notice-disagree-button,.didomi-continue-without-agreeing", more: "#didomi-notice-learn-more-button", panel: ".didomi-consent-popup-preferences" },
  { name: "quantcast", box: "#qc-cmp2-ui,.qc-cmp2-container [role=dialog]" },
  { name: "trustarc", box: "#truste-consent-track,#consent_blackbar", no: "#truste-consent-required", again: "#teconsent a" },
  { name: "sourcepoint", frame: "iframe[id^=sp_message_iframe]", box: ".message-container,[role=dialog],.message", no: "button.sp_choice_type_13,button.sp_choice_type_REJECT_ALL", save: "button.sp_choice_type_SAVE_AND_EXIT" },
  { name: "cookieyes", box: ".cky-consent-container,.cky-consent-bar", no: ".cky-btn-reject", more: ".cky-btn-customize", panel: ".cky-modal,.cky-preference-center", save: ".cky-btn-preferences", again: ".cky-btn-revisit" },
  { name: "cookieyes", box: "#cookie-law-info-bar", no: "#cookie_action_close_header_reject", again: "#cookie-law-info-again" },
  { name: "complianz", box: ".cmplz-cookiebanner", no: ".cmplz-deny", more: ".cmplz-view-preferences", save: ".cmplz-save-preferences", again: ".cmplz-manage-consent" },
  { name: "osano", box: ".osano-cm-dialog", no: ".osano-cm-denyAll,.osano-cm-deny", more: ".osano-cm-manage", panel: ".osano-cm-info-dialog", save: ".osano-cm-save", again: ".osano-cm-widget" },
  { name: "cookieconsent", box: ".cc-window", no: ".cc-deny", again: ".cc-revoke" },
  { name: "cookieconsent", box: "#cc-main .cm,#cc_div #cm", more: "#cc-main .cm [data-role=show]", panel: "#cc-main .pm,#cc_div #s-inr", save: "#cc-main [data-role=save],#s-sv-bn" },
  { name: "iubenda", box: "#iubenda-cs-banner", no: ".iubenda-cs-reject-btn", more: ".iubenda-cs-customize-btn", again: ".iubenda-tp-btn,.iubenda-cs-preferences-link" },
  { name: "klaro", box: ".klaro .cookie-notice", no: ".cn-decline", more: ".cn-learn-more", panel: ".klaro .cookie-modal", panelNo: ".cm-btn-decline", save: ".cm-btn-accept:not(.cm-btn-accept-all)" },
  { name: "borlabs", box: "#BorlabsCookieBox,.brlbs-cmpnt-dialog", no: "[data-cookie-refuse],._brlbs-refuse-btn a,.brlbs-btn-accept-only-essential", more: "[data-cookie-individual]", save: "#CookiePrefSave,.brlbs-btn-save", again: ".borlabs-cookie-preference,.borlabs-cookie-open-dialog-preferences" },
  { name: "google", box: "form[action*='//consent.google.'],form[action*='//consent.youtube.'],#CXQnmb,ytd-consent-bump-v2-lightbox", no: "#W0wltc" },
  { name: "consentmanager", box: "#cmpbox", no: "#cmpbntnotxt,.cmpboxbtnno", more: "#cmpbntcustomtxt,.cmpboxbtncustom", panel: "#cmpbox2", save: ".cmpboxbtnsave" },
  { name: "cookiescript", box: "#cookiescript_injected", no: "#cookiescript_reject", more: "#cookiescript_manage", save: "#cookiescript_save", again: "#cookiescript_badge" },
  { name: "hubspot", box: "#hs-eu-cookie-confirmation", no: "#hs-eu-decline-button", more: "#hs-eu-cookie-settings-button" },
  { name: "shopify", box: "#shopify-pc__banner", no: "#shopify-pc__banner__btn-decline", more: "#shopify-pc__banner__btn-manage-prefs", panel: "#shopify-pc__prefs__dialog", panelNo: "#shopify-pc__prefs__header-decline", save: "#shopify-pc__prefs__header-save" },
  { name: "tarteaucitron", box: "#tarteaucitronAlertBig", no: "#tarteaucitronAllDenied2", again: "#tarteaucitronManager,#tarteaucitronIcon button" },
  { name: "termly", box: ".t-consentPrompt,[class*=termly-styles-]", no: "[data-tid=banner-decline]", more: "[data-tid=banner-preferences]" },
]
