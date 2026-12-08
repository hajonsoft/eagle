const puppeteer = require("puppeteer-extra");
// Add stealth plugin and use defaults (all tricks to hide puppeteer usage)
const StealthPlugin = require("puppeteer-extra-plugin-stealth");

puppeteer.use(StealthPlugin());
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const util = require("./util");
const { getPath } = require("./lib/getPath");
const { isEnglishOnly } = require("./lib/language");
const { logBrowserError } = require("./targets/common/browser-error");
const { installTurnstileCapture, solveTurnstile } = require("./targets/common/turnstile");
const moment = require("moment");
const os = require("os");
const kea = require("./lib/kea");
const budgie = require("./budgie");
const { fetchOTPFromMailbox } = require("./lib/imap");
const { nusukNationalities: nationalities } = require("./data/nationalities");
const childProcess = require("child_process");
const sharp = require("sharp");
const registerCaptchaAbortController = new AbortController();
const loginCaptchaAbortController = new AbortController();
const { labeler } = require("./lib/labeler");
const { el } = require("date-fns/locale");
const NUSUK_FROM_EMAIL = "noreply@notifications.nusuk.sa";
const getLocalIP = () => {
  const interfaces = os.networkInterfaces();
  for (const iface of Object.values(interfaces)) {
    for (const config of iface) {
      if (config.family === "IPv4" && !config.internal) {
        return config.address;
      }
    }
  }
  return "No external IPv4 found";
};

console.log(
  isEnglishOnly()
    ? `🌐 [NETWORK] Machine IP: ${getLocalIP()}`
    : `🌐 [NETWORK] Machine IP: ${getLocalIP()} | عنوان الجهاز متاح`,
);

const MAX_PARALLEL = 15;
let nusukParallel = false;
let page;
let data;
let counter = 0;
let emailAddress;
let telephoneNumber;
let manualMode;
let nshSessionActionPending = false;
const verifyClicked = {};
const loginRetries = {};
const clicked = {};
let uploadDocumentRetries = 0;
let emailCodeCounter = 0;
const URLS = {
  SIGN_UP: "https://hajj.nusuk.sa/registration/signup",
  HOME: "https://hajj.nusuk.sa/",
  HOME2: "https://hajj.nusuk.sa/Index",
  PROFILE: "https://hajj.nusuk.sa/Account/Profile",
  VERIFY_REGISTER_EMAIL: "https://hajj.nusuk.sa/account/authorize/otp/verify",
  REGISTER_PASSWORD: "https://hajj.nusuk.sa/registration/signup/password",
  INDEX: "https://hajj.nusuk.sa/Index",
  UPLOAD_DOCUMENTS: "https://hajj.nusuk.sa/registration/documents/[0-9a-f-]+",
  COMPLETE_REGISTRATION:
    "https://hajj.nusuk.sa/registration/documents/summary/[0-9a-f-]+",
  registrationForward:
    "https://hajj.nusuk.sa/Applicants/Individual/Registration.handler=RegisterApplicant",
  LOGIN: "https://hajj.nusuk.sa/account/authorize",
  CONTACT: "https://hajj.nusuk.sa/registration/contact/[0-9a-f-]+",
  SUMMARY: "https://hajj.nusuk.sa/registration/form/step1/[0-9a-f-]+",
  SUMMARY2: "https://hajj.nusuk.sa/registration/form/step2/[0-9a-f-]+",
  PREFERENCES: "https://hajj.nusuk.sa/Registration/Preferences/[0-9a-f-]+",
  PREFERENCES_YOURS:
    "https://hajj.nusuk.sa/Registration/Preferences/yours/[0-9a-f-]+",
  REGISTRATION_SUMMARY: "https://hajj.nusuk.sa/registration/summary/[0-9a-f-]+",
  SUCCESS: "https://hajj.nusuk.sa/registration/completed",
  MEMBERS: "https://hajj.nusuk.sa/profile/myfamily/members",
  SIGNOUT: "https://hajj.nusuk.sa/Account/Signout",
  DASHBOARD: "https://hajj.nusuk.sa/profile/dashboard",
  PACKAGES: "https://hajj.nusuk.sa/packages",
  PACKAGE_SUMMARY: "https://hajj.nusuk.sa/sp/package/summary/[0-9a-f-]+",
  CONFIGURE_PACKAGE:
    "https://hajj.nusuk.sa/package/[0-9a-f-]+/booking/rooms/configure",
  ADDITIONAL_SERVICES:
    "https://hajj.nusuk.sa/package/[0-9a-f-]+/booking/[0-9a-f-]+/services/configure",
  CONFIGURE_ADDITIONAL_SERVICES:
    "https://hajj.nusuk.sa/package/[0-9a-f-]+/booking/[0-9a-f-]+/services/configure",
  CONFIGURE_FLIGHTS:
    "https://hajj.nusuk.sa/package/[0-9a-f-]+/booking/[0-9a-f-]+/flights/configure",
  CONFIGURE_TRANSPORTATION:
    "https://hajj.nusuk.sa/package/[0-9a-f-]+/booking/[0-9a-f-]+/transportation/configure",
  CONFIGURE_TRANSPORTATIONS:
    "https://hajj.nusuk.sa/package/[0-9a-f-]+/booking/[0-9a-f-]+/transportations/configure",
  SAVE_CONFIGURATION:
    "https://hajj.nusuk.sa/package/[0-9a-f-]+/booking/[0-9a-f-]+/checkout",
  REMITTANCES: "https://hajj.nusuk.sa/wallet/remittances",
  PURCHASE_RESULT:
    "https://hajj.nusuk.sa/package/[0-9a-f-]+/booking/[0-9a-f-]+/result",
  AGREE_FLIGHT:
    "https://hajj.nusuk.sa/package/[0-9a-f-]+/booking/[0-9a-f-]+/flightsb2c",
};

function getOTPEmailAddress(email) {
  // if (
  //   email.includes(".gmail") ||
  //   email.includes(".yahoo") ||
  //   email.includes(".outlook")
  // ) {
  //   const domain = data.system.username.includes("@")
  //     ? data.system.username.split("@")[1]
  //     : data.system.username;
  //   return `admin@${domain}`;
  // }
  return email;
}

function getLogFile() {
  const logFolder = path.join(getPath("log"), data.info.munazim);
  if (!fs.existsSync(logFolder)) {
    fs.mkdirSync(logFolder, { recursive: true });
  }
  const logFile = path.join(logFolder, data.info.caravan + "_ehj.txt");
  return logFile;
}

let startTime;
const config = [
  {
    name: "home",
    url: URLS.HOME,
    controller: {
      name: "home",
      selector:
        "#navbarNav > div > ul.navbar-nav.align-items-center.flex-lg-grow-1.justify-content-lg-around",
      action: async () => {
        const selectedTraveler = await page.$eval(
          "#hajonsoft_select",
          (el) => el.value
        );
        if (selectedTraveler) {
          fs.writeFileSync(getPath("selectedTraveller.txt"), selectedTraveler);
          await loginOrRegister(selectedTraveler);
        }
      },
    },
  },
  {
    name: "home",
    url: URLS.HOME2,
    controller: {
      name: "home",
      selector:
        "body > main > div.home-full-bg > div.container-lg.container-fluid.h-100 > div.row.z-1.position-relative.align-content-end.home-full-text > div > h3",
      action: async () => {
        const selectedTraveler = await page.$eval(
          "#hajonsoft_select",
          (el) => el.value
        );
        if (selectedTraveler) {
          fs.writeFileSync(getPath("selectedTraveller.txt"), selectedTraveler);
          await loginOrRegister(selectedTraveler);
        }
      },
    },
  },
  {
    name: "signup-step1",
    url: URLS.SIGN_UP,
    controller: {
      selector: "#main-nav",
      action: async () => {
        const selectedTraveler = await page.$eval(
          "#hajonsoft_select",
          (el) => el.value
        );
        if (selectedTraveler) {
          fs.writeFileSync(getPath("selectedTraveller.txt"), selectedTraveler);
          await signup_step1(selectedTraveler);
        }
      },
    },
  },
  {
    name: "verify-register-email",
    regex: URLS.VERIFY_REGISTER_EMAIL,
    focus: "#rc-anchor-container > div.rc-anchor-content",
  },
  {
    name: "signup-password",
    url: URLS.REGISTER_PASSWORD,
  },
  {
    name: "profile",
    url: URLS.PROFILE,
  },
  {
    name: "index",
    url: URLS.INDEX,
  },
  {
    name: "signout",
    url: URLS.SIGNOUT,
  },
  {
    name: "upload-documents",
    regex: URLS.UPLOAD_DOCUMENTS,
    controller: {
      selector:
        "#upload-documents-title",
      name: "upload_documents",
      action: async () => {
        const selectedTraveler = await page.$eval(
          "#hajonsoft_select",
          (el) => el.value
        );
        if (selectedTraveler) {
          fs.writeFileSync(getPath("selectedTraveller.txt"), selectedTraveler);
          await uploadDocuments(selectedTraveler);
        }
      },
    },
  },
  {
    name: "complete-registration",
    regex: URLS.COMPLETE_REGISTRATION,
    controller: {
      selector: "#main-nav",
      name: "complete_registration",
      action: async () => {
        const selectedTraveler = await page.$eval(
          "#hajonsoft_select",
          (el) => el.value
        );
        if (selectedTraveler) {
          fs.writeFileSync(getPath("selectedTraveller.txt"), selectedTraveler);
          await completeRegistration(selectedTraveler);
        }
      },
    },
  },
  {
    name: "contact",
    regex: URLS.CONTACT,
  },
  {
    name: "summary",
    regex: URLS.SUMMARY,
    controller: {
      name: "summary",
      selector:
        "#main-nav",
      action: async () => {
        const selectedTraveler = await page.$eval(
          "#hajonsoft_select",
          (el) => el.value
        );
        if (selectedTraveler) {
          fs.writeFileSync(getPath("selectedTraveller.txt"), selectedTraveler);
          await summaryResidence(selectedTraveler);
        }
      },
    },
  },
  {
    name: "summary2",
    regex: URLS.SUMMARY2,
  },
  {
    name: "preferences",
    regex: URLS.PREFERENCES,
  },
  {
    name: "preferences_yours",
    regex: URLS.PREFERENCES_YOURS,
  },
  {
    name: "registration-summary",
    regex: URLS.REGISTRATION_SUMMARY,
  },
  {
    name: "login",
    url: URLS.LOGIN,
    controller: {
      name: "login",
      selector:
        "#main-nav",
      action: async () => {
        const selectedTraveler = await page.$eval(
          "#hajonsoft_select",
          (el) => el.value
        );
        if (selectedTraveler) {
          fs.writeFileSync(getPath("selectedTraveller.txt"), selectedTraveler);
          await loginPassenger(selectedTraveler);
        }
      },
    },
  },
  {
    name: "success",
    regex: URLS.SUCCESS,
  },
  {
    name: "members",
    regex: URLS.MEMBERS,
    controller: {
      name: "members",
      selector:
        "#main-nav",
      action: async () => {
        const selectedTraveler = await page.$eval(
          "#hajonsoft_select",
          (el) => el.value
        );
        if (selectedTraveler) {
          fs.writeFileSync(getPath("selectedTraveller.txt"), selectedTraveler);
          await addNewMember(selectedTraveler);
        }
      },
    },
  },
  {
    name: "dashboard",
    regex: URLS.DASHBOARD,
  },
  {
    name: "packages",
    regex: URLS.PACKAGES,
  },
  {
    name: "package-summary",
    regex: URLS.PACKAGE_SUMMARY,
  },
  {
    name: "configure-package",
    regex: URLS.CONFIGURE_PACKAGE,
  },
  {
    name: "additional-services",
    regex: URLS.ADDITIONAL_SERVICES,
  },
  {
    name: "configure-additional-services",
    regex: URLS.CONFIGURE_ADDITIONAL_SERVICES,
  },
  {
    name: "configure-flights",
    regex: URLS.CONFIGURE_FLIGHTS,
  },
  {
    name: "configure-transportation",
    regex: URLS.CONFIGURE_TRANSPORTATION,
  },
  {
    name: "configure-transportations",
    regex: URLS.CONFIGURE_TRANSPORTATIONS,
  },
  {
    name: "save-configuration",
    regex: URLS.SAVE_CONFIGURATION,
  },
  {
    name: "remittances",
    regex: URLS.REMITTANCES,
  },
  {
    name: "purchase-result",
    regex: URLS.PURCHASE_RESULT,
  },
  {
    name: "agree-flight",
    regex: URLS.AGREE_FLIGHT,
  },
];

async function send(sendData) {
  data = sendData;
  if (process.argv.includes("--nusuk")) {
    nusukParallel = true;
    await runParallel();
    return;
  }
  page = await util.initPage(config, (res) => {
    // The route watcher can tick before initPage has returned the page.
    if (!page) return false;
    return onContentLoaded(res);
  }, data);
  await installTurnstileCapture(page);
  if ((await page.url()) === "about:blank") {
    await page.goto(URLS.HOME, { waitUntil: "domcontentloaded" });
  }
  util.notifyExternalChromeReady();
}
let timeoutId;
const MAX_WAIT_TIME_MS = 600000;
const handleTimeout = async () => {
  console.error(
    "Timeout occurred: onContentLoaded not triggered within 10 minutes."
  );
  await takeScreenShot();
  if (global.visualHeadless) {
    return;
  } else {
    await page.browser().close();
    process.exit(0);
  }
};

function readSubmissionGorilla() {
  if (!data.system.gorillaScript) {
    return;
  }
  if (data.system.gorillaScript?.stop || global.submissionGorilla?.stop) {
    console.log("submission gorilla stopped");
    return;
  }
  try {
    let gorillaJSON =
      typeof data.system.gorillaScript === "string"
        ? JSON.parse(data.system.gorillaScript)
        : data.system.gorillaScript;
    if (
      typeof gorillaJSON === "string" &&
      /^[\s]*[\[{]/.test(gorillaJSON)
    ) {
      gorillaJSON = JSON.parse(gorillaJSON);
    }
    if (gorillaJSON?.disabled) {
      return;
    }
    global.submissionGorilla = gorillaJSON;
    console.log("submission gorilla loaded", global.submissionGorilla);
  } catch (error) {
    console.error("Invalid Gorilla Script; skipping Gorilla actions", error);
  }
}
async function onContentLoaded(res) {
  await installTurnstileCapture(page);
  await installNshSessionControls();
  clearTimeout(timeoutId);
  timeoutId = setTimeout(handleTimeout, MAX_WAIT_TIME_MS);
  counter = util.useCounter(counter);
  if (counter >= data?.travellers?.length) {
    util.setCounter(0);
    if (fs.existsSync(getPath("loop.txt"))) {
      fs.unlinkSync(getPath("loop.txt"));
    }
  }
  const pageUrl = await page.url();
  console.log(
    "🚀 ~ file: nsh.js ~ line 139 ~ onContentLoaded ~ pageUrl",
    pageUrl
  );
  readSubmissionGorilla();
  const beforeGorillaConfig = await util.findGorillaConfig(
    pageUrl,
    data.system.gorillaScript
  );
  if (beforeGorillaConfig?.executeBefore) {
    try {
      await gorillaHandler(beforeGorillaConfig);
    } catch (err) {
      console.log(err);
    }
  }
  const currentConfig = util.findConfig(pageUrl, config);
  try {
    await pageContentHandler(currentConfig);
  } catch (err) {
    logBrowserError(err, `Nusuk Hajj: ${currentConfig?.name || "processing the page"}`);
    return false;
  }

  const afterGorillaConfig = await util.findGorillaConfig(
    pageUrl,
    data.system.gorillaScript
  );
  if (afterGorillaConfig && !afterGorillaConfig.executeBefore) {
    try {
      await gorillaHandler(afterGorillaConfig);
    } catch (err) {
      console.log(err);
    }
  }
}

async function installNshSessionControls() {
  if (!util.isExternalChromeSession()) return;

  await util.commander(page, {
    controller: {
      name: "nshExternalChromeSession",
      title: "NSH Chrome session",
      arabicTitle: "جلسة Chrome - نسك",
      fixedTopFullWidth: true,
      mountId: "hajonsoft-eagle-nsh-session",
      alert:
        "Disconnect leaves Chrome open. Rerun the same Eagle command with --nsh-external-chrome to resume on this page. | فصل الاتصال يُبقي Chrome مفتوحًا. أعد تشغيل الأمر نفسه مع --nsh-external-chrome لاستئناف العمل على هذه الصفحة.",
      buttons: [
        {
          name: "disconnect",
          title: "Disconnect",
          arabicTitle: "قطع الاتصال",
          displayResult: true,
          action: async () => {
            if (nshSessionActionPending) {
              return "Disconnect already pending. | يجري فصل الاتصال بالفعل.";
            }
            nshSessionActionPending = true;
            setTimeout(() => {
              page.browser().disconnect();
              process.exit(0);
            }, 750);
            return "Disconnecting. Chrome will stay open. | جارٍ فصل الاتصال. سيظل Chrome مفتوحًا.";
          },
        },
        {
          name: "restart",
          title: "Restart automation",
          arabicTitle: "إعادة تشغيل الأتمتة",
          displayResult: true,
          action: async () => {
            if (nshSessionActionPending) {
              return "Restart already pending. | تجري إعادة التشغيل بالفعل.";
            }
            nshSessionActionPending = true;
            setTimeout(() => {
              let restartAccepted = false;
              let failureReported = false;
              const restartProcess = childProcess.spawn(
                process.execPath,
                [...process.execArgv, ...process.argv.slice(1)],
                {
                  cwd: process.cwd(),
                  env: {
                    ...process.env,
                    EAGLE_NSH_RESTART_CHILD: "1",
                  },
                  detached: true,
                  stdio: ["ignore", "ignore", "ignore", "ipc"],
                },
              );
              const reportFailure = (error) => {
                if (restartAccepted || failureReported) return;
                failureReported = true;
                nshSessionActionPending = false;
                console.error("Could not restart NSH automation:", error);
              };

              restartProcess.on("message", (message) => {
                if (message?.type !== "nsh-external-chrome-ready") return;
                restartAccepted = true;
                page.browser().disconnect();
                process.exit(0);
              });
              restartProcess.once("error", reportFailure);
              restartProcess.once("exit", (code, signal) => {
                reportFailure(
                  new Error(
                    `Restart process exited before reconnecting (code ${code}, signal ${signal}).`,
                  ),
                );
              });
              restartProcess.unref();
            }, 750);
            return "Restarting automation on this page. | جارٍ إعادة تشغيل الأتمتة على هذه الصفحة.";
          },
        },
      ],
    },
  });
}

// TODO: Refactor instead of a big switch case, see what other options you could utilize.
async function pageContentHandler(currentConfig) {
  const passenger = data.travellers[util.getSelectedTraveler()];
  const cookieActions = getGorillaCookieActions();
  const currentUrl = await page.url();
  if (isNusukHomeUrl(currentUrl)) {
    const primaryIndex = cookieActions.length
      ? Math.max(
          cookieActions.findIndex((action) => action.operation === "delete"),
          0
        )
      : -1;
    const primaryButton =
      primaryIndex >= 0
        ? createGorillaCookieButton(cookieActions[primaryIndex], primaryIndex)
        : null;
    const extraButtons = cookieActions.flatMap((action, index) =>
      index === primaryIndex ? [] : [createGorillaCookieButton(action, index)]
    );
    if (cookieActions.length) {
      console.log(
        "[NSH] Adding Gorilla cookie commander",
        cookieActions.map(({ operation, pattern }) => ({ operation, pattern }))
      );
    } else {
      console.warn(
        "[NSH] Showing Gorilla script diagnostic commander without buttons",
        {
          gorillaScriptPresent: Boolean(data.system.gorillaScript),
          submissionGorillaIsArray: Array.isArray(global.submissionGorilla),
        }
      );
    }
    await util.commander(page, {
      controller: {
        selector: "#main-nav",
        name: "gorillaCookieCommander",
        title: primaryButton?.title || "Gorilla script diagnostic",
        arabicTitle: primaryButton?.arabicTitle || "تشخيص نص Gorilla",
        alert: primaryButton
          ? "Cookie actions only run when you choose a button | لا تُنفّذ إجراءات ملفات الارتباط إلا عند اختيار زر"
          : getGorillaScriptDiagnostic(),
        fixedTopFullWidth: true,
        mountId: "hajonsoft-eagle-gorilla-commander",
        repeatable: true,
        ...(primaryButton ? { action: primaryButton.action } : {}),
        buttons: extraButtons,
      },
    });
  }

  // TODO: Create configHandler function that checks if there is a controller and execute it, if screen shot is expected,
  // if a scroll is expected
  if (currentConfig.controller && currentConfig.name !== "home") {
    await util.controller(page, currentConfig, data.travellers);
  }
  if (currentConfig.focus) {
    try {
      await page.$eval(currentConfig.focus, (el) =>
        el.scrollIntoView({ behavior: "smooth", block: "start" })
      );
    } catch { }
  }
  switch (currentConfig.name) {
    case "home":
      if (currentConfig.controller) {
        await util.controller(page, currentConfig, data.travellers);
      }
      const leads = data.travellers.filter(
        (traveller) =>
          !traveller.isCompanion &&
          traveller.email &&
          !traveller.email.includes(".companion")
      );

      if (leads.length > 1) {
        await util.commander(page, {
          controller: {
            selector:
              "body > main > div.home-full-bg > div.container-lg.container-fluid.h-100 > div.row.z-1.position-relative.align-content-end.home-full-text > div > h3",
            title: `Login All Passengers (${Math.min(
              leads.length,
              MAX_PARALLEL
            )}/${leads.length})`,
            arabicTitle: "تسجيل الدخول لجميع الركاب",
            name: "parallel",
            action: async () => {
              await runParallel();
            },
          },
        });
      }
      if (global.visualHeadless && cookieActions.length) {
        break;
      }
      if (global.headless || global.visualHeadless) {
        // if (passenger.isCompanion) {
        //   console.log("can not login as a companion")
        //   await page.browser().close();
        //   return;
        // }
        await loginOrRegister(util.getSelectedTraveler());
        return;
      }
      break;
    case "index":
      if (manualMode === "login") {
        await page.goto(URLS.LOGIN);
      }
      break;
    case "profile":
      // take screenshot and save it as the visa picture
      const pageElement = await page.$("body");
      // save screenshot to kea
      try {
        await util.screenShotToKea(
          pageElement,
          data.system.accountId,
          passenger,
          "Embassy"
        );
      } catch (error) { }
      util.incrementSelectedTraveler();
      kea.updatePassenger(data.system.accountId, passenger.passportNumber, {
        "submissionData.nsh.status": "Submitted",
        eNumber: "completed",
      });
      if (fs.existsSync(getPath("loop.txt"))) {
        await page.goto("https://hajj.nusuk.sa/Account/Signout");
      }
      break;
    case "signup-step1":
      await page.evaluate(() => {
        window.scrollTo(0, document.body.scrollHeight);
      });
      if (!manualMode) {
        manualMode = currentConfig.name;
      }
      if (fs.existsSync(getPath("loop.txt"))) {
        await signup_step1(util.getSelectedTraveler());
      }
      await signup_step1(util.getSelectedTraveler());
      break;
    case "verify-register-email":
      emailCodeCounter = 0;
      // stop captcha attempts
      // registerCaptchaAbortController.abort();
      // loginCaptchaAbortController.abort();

      await page.waitForSelector(
        "#otp-inputs > input:nth-child(2)",
        { visible: true }
      );

      await util.infoMessage(page, "OTP ...");

      await util.commander(page, {
        controller: {
          selector:
            "#otp-heading",
          title: "Get Code",
          arabicTitle: "احصل عالرمز",
          name: "otp",
          action: async () => {
            emailCodeCounter = 0;
            await getOTPCode();
          },
        },
      });
      await getOTPCode();
      await new Promise((resolve) => setTimeout(resolve, 2000));
      try {
        const modal = await page.$(
          `#otp-inputs > input:nth-child(2)`
        );
        if (modal) {
          await page.click(
            "body > div.swal-overlay.swal-overlay--show-modal > div > div.swal-footer > div > button"
          );
        }
      } catch { }
      break;
    case "signup-password":
      await util.commit(
        page,
        [
          {
            selector: "#CreatePasswordViewModel_Password",
            value: (row) => getPassword(row),
          },
          {
            selector: "#CreatePasswordViewModel_PasswordConfirmation",
            value: (row) => getPassword(row),
          },
        ],
        passenger
      );
      if (!clicked?.[currentConfig.name]?.[passenger.passportNumber]) {

        await kea.updatePassenger(
          data.system.accountId,
          passenger.passportNumber,
          {
            email: passenger.email,
            phone: passenger.mobileNumber,
          }
        );

        const createAccountSelector =
          "body > div.swal-overlay.swal-overlay--show-modal > div > div.swal-footer > div > button";

        await util.clickWhenReady(createAccountSelector, page);
        // save the email only at this stage
        clicked[currentConfig.name] = {};
        clicked[currentConfig.name][passenger.passportNumber] = true;
      }
      break;
    case "register":
      await page.evaluate(() => {
        document.scrollTo(0, document.body.scrollHeight);
      });
      if (!manualMode) {
        manualMode = currentConfig.name;
      }
      await util.commander(page, {
        controller: {
          selector:
            "#footerId > div > div:nth-child(1) > div.col-lg-3.offset-lg-3.col-md-4.offset-md-4",
          title: "Remember",
          arabicTitle: "تذكر",
          name: "rememberPassword",
          action: async () => {
            // store password into budgie
            const nusukPhone = await page.$eval(
              "#ApplicantRegistrationViewModel_MobileNumber",
              (el) => el.value
            );
            if (nusukPhone) {
              budgie.save("nusuk-hajj-phone", nusukPhone.toString());
            }

            const nusukResidence = await page.$eval(
              "#ApplicantRegistrationViewModel_CountryResidenceId",
              (el) => el.value
            );
            if (nusukResidence) {
              budgie.save("nusuk-hajj-residence", nusukResidence.toString());
            }
          },
        },
      });
      break;
    case "complete-registration":
      // This code seems to be ok, just in case you think about it again, you are not supposed to come here if the manual mode is register
      if (manualMode === "register") {
        const errorMessage = await page.$eval(
          "body > div.swal-overlay.swal-overlay--show-modal > div > div.swal-text",
          (el) => (el ? el.innerText : null)
        );
        util.infoMessage(
          page,
          `🚦 passenger ${passenger.slug} ERROR not registered`
        );
        kea.updatePassenger(data.system.accountId, passenger.passportNumber, {
          "submissionData.nsh.status": "Rejected",
          "submissionData.nsh.rejectionReason": errorMessage || "Unknown error",
        });
        util.incrementSelectedTraveler();
      }
      await completeRegistration(util.getSelectedTraveler());
      break;
    case "contact":
      // review telephone number
      await util.commit(
        page,
        [
          {
            selector: "#ContactDetailsViewModel_Contact_MobileNumber",
            value: () =>
              telephoneNumber ||
              passenger.mobileNumber ||
              suggestPhoneNumber(util.getSelectedTraveler()),
          },
          {
            selector: "#ContactDetailsViewModel_Contact_StreetAddress",
            value: () => "123 main st city state",
          },
          {
            selector: "#ContactDetailsViewModel_Contact_HomeAddress",
            value: () => "123 main st city state",
          },
          {
            selector: "#ContactDetailsViewModel_Contact_SocialStatusId",
            value: () => "4",
          },
          {
            selector: "#ContactDetailsViewModel_Contact_ApartmentHouseNumber",
            value: () => "1",
          },
          {
            selector: "#ContactDetailsViewModel_Occupation_Name",
            value: () => "unknown",
          },
          {
            selector: "#ContactDetailsViewModel_Occupation_CurrentEmployer",
            value: () => "unknown",
          },
          {
            selector: "#ContactDetailsViewModel_Occupation_PreviousWork",
            value: () => "unknown",
          },
          {
            selector: "#ContactDetailsViewModel_Occupation_NameSector",
            value: () => "Private",
          },
          {
            selector: "#ContactDetailsViewModel_Arrival_EntryTypeId",
            value: () => "1",
          },
          {
            selector: "#ContactDetailsViewModel_Arrival_TravelIdentifier",
            value: () => "SV123",
          },
          {
            selector: "#ContactDetailsViewModel_Arrival_TotalExpectedDays",
            value: () => "20",
          },
          {
            selector: "#ContactDetailsViewModel_Contact_PoBox",
            value: () => "123",
          },
          {
            selector: "#ContactDetailsViewModel_Contact_ZipCode",
            value: () => "123",
          },
        ],
        passenger
      );
      // select first embassy #ContactDetailsViewModel_Contact_EmbassyId
      const embassySelector = "#ContactDetailsViewModel_Contact_EmbassyId";
      const firstOption = await page.$eval(embassySelector, (e) => {
        const options = e.querySelectorAll("option");
        for (const opt of options) {
          if (opt.value && /[0-9]/.test(opt.value)) {
            return { value: opt.value, label: opt.innerText };
          }
        }
      });
      if (firstOption) {
        await page.$eval(
          "#select2-ContactDetailsViewModel_Contact_EmbassyId-container",
          (e, val) => (e.innerText = val),
          firstOption.label
        );
        await page.select(embassySelector, firstOption.value);
      }
      await page.evaluate(() => {
        window.scrollTo(0, document.body.scrollHeight);
      });
      // await util.clickWhenReady(
      //   "#ContactDetailsViewModel_Arrival_ExpectedEntryDate",
      //   page
      // );
      // await page.waitForSelector(
      //   "body > div.datepick-popup > div > div.datepick-month-row > div > div > select:nth-child(1)"
      // );
      // await page.select(
      //   "body > div.datepick-popup > div > div.datepick-month-row > div > div > select:nth-child(1)",
      //   "6/2024"
      // );
      // wait 500 ms for the days to load, then select the day
      await new Promise((resolve) => setTimeout(resolve, 500));

      // await page.click(
      //   "body > div.datepick-popup > div > div.datepick-month-row > div > table > tbody > tr:nth-child(2) > td:nth-child(6) > a"
      // );
      if (global.headless || global.visualHeadless) {
        const nextSelector =
          "body > main > div.system > div > form > div.d-flex.align-items-md-center.justify-content-md-between.px-3.mb-4.flex-wrap.flex-column-reverse.flex-md-row > div.d-flex.justify-content-end.order-md-2.next-buttons > div > button.btn.btn-main.btn-next.mb-3";
        try {
          await page.waitForSelector(nextSelector);
          await page.click(nextSelector);
        } catch { }
      }
      break;
    case "summary":
      // if (passenger.nationality.code !== data.system.country.code) {
      //   await summaryResidence(util.getSelectedTraveler());
      // } else {
      //   await checkIfNotChecked("#HaveValidResidencyNo");
      // }
      await checkIfNotChecked("#PreviouslyReceivedVisaEnterKSANo");
      await checkIfNotChecked("#PreviousKSAVisaRejectionNo");
      await checkIfNotChecked("#PassportHasRestrictionForOneTripNo");
      await checkIfNotChecked("#HaveRelativesResigingInKSANo");
      await checkIfNotChecked("#HoldOtherNationalitiesNo");
      await checkIfNotChecked("#TraveledToOtherCountriesNo");
      if (global.headless || global.visualHeadless) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        const nextSelector =
          "body > main > div.system > div > div.system-content.p-3 > form > div.d-flex.align-items-md-center.justify-content-md-between.mb-4.flex-wrap.flex-column-reverse.flex-md-row > div.ms-auto.order-md-2.next-buttons > div > button.btn.btn-main.btn-next.mb-3";
        try {
          await page.waitForSelector(nextSelector);
          await page.click(nextSelector);
        } catch { }
      }
      break;
    case "summary2":
      await checkIfNotChecked("#DeportedFromAnyCountryBeforeNo");
      await checkIfNotChecked("#WorkedInMediaOrPoliticsNo");
      await checkIfNotChecked("#ServedInArmedOrSecurityForcesNo");
      await checkIfNotChecked("#SentencedToPrisonBeforeNo");
      await checkIfNotChecked("#ConvictedInSmugglingMoneyLaunderingNo");
      await checkIfNotChecked("#BelongedToTerroristOrganizationBeforeNo");
      await checkIfNotChecked("#RequiredVaccinationsBeenTakenYes");
      await checkIfNotChecked("#HaveAnyPhysicalDisabilityNo");
      await checkIfNotChecked("#ArrestedOrConvictedForTerrorismBeforeNo");
      await new Promise((resolve) => setTimeout(resolve, 1000));

      await util.commit(
        page,
        [
          {
            selector:
              "#BackgroundStepTwoViewModel_RequiredVaccinationsBeenTakenAnswer",
            value: () => "ACWY",
          },
        ],
        {}
      );
      await page.evaluate(() => {
        window.scrollTo(0, document.body.scrollHeight);
      });
      if (global.headless || global.visualHeadless) {
        const nextSelector =
          "body > main > div.system > div > div.system-content.p-3 > form > div.d-flex.align-items-md-center.justify-content-md-between.mb-4.flex-wrap.flex-column-reverse.flex-md-row > div.ms-auto.order-md-2.next-buttons > div > button.btn.btn-main.btn-next.mb-3";
        try {
          await page.waitForSelector(nextSelector);
          await page.click(nextSelector);
        } catch { }
      }
      break;
    case "preferences":
      await page.evaluate(() => {
        window.scrollTo(0, document.body.scrollHeight);
      });
      await util.clickWhenReady(
        "body > main > div.system > div > form > div.d-flex.align-items-md-center.justify-content-md-between.px-3.mb-4.flex-wrap.flex-column-reverse.flex-md-row > div.d-flex.justify-content-end.order-md-2.next-buttons > div > button.btn.btn-main.btn-next.mb-3",
        page
      );
      break;
    case "preferences_yours":
      await page.evaluate(() => {
        // Get all elements with an ID ending in "No"
        const radioButtons = document.querySelectorAll('[id$="No"]');

        // Iterate over each element and click it
        radioButtons.forEach((radioButton) => {
          radioButton.click();
        });
      });
      await util.commit(
        page,
        [
          {
            selector: "#PreferenceAnswerViewModel_BloodType",
            value: () => "1",
          },
        ],
        {}
      );
      if (global.headless || global.visualHeadless) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        const nextSelector =
          "body > main > div.system > div > form > div.d-flex.align-items-md-center.justify-content-md-between.px-3.mb-4.flex-wrap.flex-column-reverse.flex-md-row > div.ms-auto.order-md-2.next-buttons > div > button.btn.btn-main.btn-next.mb-3";
        try {
          await page.waitForSelector(nextSelector);
          await page.click(nextSelector);
        } catch { }
      }
      break;
    case "registration-summary":
      await checkIfNotChecked("#summarycheck1");
      await checkIfNotChecked("#summarycheck2");
      await checkIfNotChecked("#summarycheck3");
      await checkIfNotChecked("#summarycheck5");
      await page.evaluate(() => {
        window.scrollTo(0, document.body.scrollHeight);
      });

      await util.clickWhenReady(
        "body > main > div.system > div > form > div > div.d-flex.justify-content-end.order-md-2.next-buttons > div > button",
        page
      );
      if (global.headless || global.visualHeadless) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        const nextSelector =
          "body > main > div.system > div > form > div.d-flex.align-items-md-center.justify-content-md-between.px-3.mb-4.flex-wrap.flex-column-reverse.flex-md-row > div.ms-auto.order-md-2.next-buttons > div > button.btn.btn-submit.font-semibold.text-white.mb-3";
        try {
          await page.waitForSelector(nextSelector);
          await page.click(nextSelector);
        } catch { }
      }
      break;
    case "upload-documents":
      // Close the modal by clicking this element if it is in the DOM
      // const documentGuideSelector =
      //   "#uploadDocumentsGuide > div > div > div > div.d-flex.align-items-center.justify-content-between > span";
      // await util.clickWhenReady(documentGuideSelector, page);

      // await page.evaluate(() => {
      //   window.scrollTo(0, document.body.scrollHeight);
      // });

      await util.commander(page, {
        controller: {
          selector:
            "#upload-documents-description",
          title: "Upload Original",
          arabicTitle: "تحميل الأصلي",
          name: "uploadOriginalCommander",
          action: async () => {
            await uploadDocuments(util.getSelectedTraveler(), true);
          },
        },
      });

      await util.commander(page, {
        controller: {
          selector:
            "#dga-inner-page-header > div > div > div > a",
          title: "Upload Sample",
          arabicTitle: "تحميل عينات",
          name: "uploadDocumentsCommander",
          action: async () => {
            await pasteSimulatedPassport();
          },
        },
      });

      // in Companion mode do not upload documents
      if (!clicked[passenger.passportNumber + "documents"]) {
        clicked[passenger.passportNumber + "documents"] = true;
        await uploadDocuments(util.getSelectedTraveler());
      }
      if (global.headless || global.visualHeadless) {
        // wait for 5 seconds
        await new Promise((resolve) => setTimeout(resolve, 5000));
        await page.click("#next-btn");
      }
      // Do you have residence Id
      // await util.clickWhenReady("#HaveValidResidencyNo", page);
      break;
    case "login":
      if (global.headless || global.visualHeadless) {
        if (passenger.mofaNumber?.startsWith("PENDING")) {
          console.log(
            "🚦 passenger",
            passenger.slug,
            "Has PENDING Application, Please clear MOFA# field to try again"
          );
          await page.browser().close();
          process.exit(0);
        }
      }
      await closeAccountCreatedSuccessModal();
      if (!manualMode) {
        manualMode = currentConfig.name;
      }
      if (manualMode === "register") {
        util.infoMessage(page, `🧟 passenger ${passenger.slug} saved`);
        kea.updatePassenger(data.system.accountId, passenger.passportNumber, {
          "submissionData.nsh.status": "Submitted",
          email: passenger.email,
        });
        util.incrementSelectedTraveler();
        await page.goto(
          "https://hajj.nusuk.sa/Applicants/Individual/Registration/Index"
        );
        return;
      }
      await loginPassenger(util.getSelectedTraveler());
      break;

    case "success":
      if (global.headless || global.visualHeadless) {
        await page.goto("https://hajj.nusuk.sa/profile/myfamily/members");
      }

      // logout after 10 seconds if the user did not go to another page
      setTimeout(async () => {
        const currentUrl = await page.url();
        if (currentUrl === URLS.SUCCESS && !process.argv.includes("--auto")) {
          await page.goto("https://hajj.nusuk.sa/Account/SignOut");
        }
      }, 10000);
      break;
    case "members":
      if (global.headless || global.visualHeadless) {
        if (data.travellers.length > 1) {
          // get all registered family members
          await page.waitForSelector("#members-container");
          // Extract names inside <h6> elements
          const passengerNames = await page.evaluate(() => {
            const container = document.querySelector("#members-container");
            if (!container) return [];

            // Select all the child divs
            const childDivs = container.querySelectorAll("div");

            // Iterate over the divs and extract the <h6> text
            const names = [];
            childDivs.forEach((child) => {
              const h6Element = child.querySelector(
                "div.col-12.col-md-6.col-lg-6 > a > h6"
              );
              if (h6Element) {
                names.push(h6Element.innerText.trim());
              }
            });

            return names;
          });
          while (true) {
            util.incrementSelectedTraveler(); // Move to the next traveler
            const currentPassenger =
              data.travellers[util.getSelectedTraveler()]; // Get the current traveler

            // Combine first and last name to match the format in passengerNames
            const fullName =
              `${currentPassenger.name.first} ${currentPassenger.name.last}`.trim();

            // Check if the full name exists in the passengerNames array
            if (!passengerNames.includes(fullName)) {
              // If not found, call addNewMember and break the loop
              await addNewMember(util.getSelectedTraveler());
              break;
            }

            // Optional safeguard to prevent infinite loops
            if (util.getSelectedTraveler() >= data.travellers.length - 1) {
              await takeScreenShot();
              console.error("No family members found to add.");
              await page.browser().close();
              process.exit(0);
              break;
            }
          }
        } else {
          await takeScreenShot();
          await page.browser().close();
          process.exit(0);
          break;
        }
      }
      break;
    case "signout":
      util.incrementSelectedTraveler();
      break;
    case "dashboard":
      await util.commander(page, {
        controller: {
          selector:
            "body > main > div.container-xxl.container-fluid.py-4 > div.row.welcome-area.mt-4 > div > h4",
          title: "Stop Auto Mode",
          arabicTitle: "إيقاف الوضع التلقائي",
          name: "autoModeNsk",
          action: async () => {
            global.submissionGorilla = {
              stop: true,
            };
          },
        },
      });
      await new Promise((resolve) => setTimeout(resolve, 2000));
      if (global.headless || global.visualHeadless) {
        const canProceed = await checkCanPay();
        if (!canProceed) {
          if (global.visualHeadless) {
            return;
          } else {
            await page.browser().close();
            process.exit(0);
          }
        }
        // put the package into the cart if the payment is not requested. if payment instruction is present then do not change the package
        try {
          if (
            global.submissionGorilla?.package &&
            !global.submissionGorilla?.pay
          ) {
            const packageId = global.submissionGorilla.package.split("/").pop();
            console.log(
              "🚀 ~ file: nsh.js ~ line 139 ~ onContentLoaded ~ packageId",
              packageId
            );
            await page.goto(
              `https://hajj.nusuk.sa/package/${packageId}/booking/rooms/configure`
            );
            return;
          }
        } catch { }
        try {
          const bookingDetailsButtonTextSelector =
            "body > main > div.container-xxl.container-fluid.py-4 > div:nth-child(3) > div.col-12.col-xl-8.main-content > div.row.cards > div:nth-child(1) > div > div > div > div:nth-child(4) > div > div.text-end > a > span";
          const bookingDetailsButtonText = await page.$eval(
            bookingDetailsButtonTextSelector,
            (el) => {
              if (el) {
                return el.textContent;
              } else {
                return null;
              }
            }
          );

          if (bookingDetailsButtonText?.includes("Booking Details")) {
            const href = await page.$eval(
              "body > main > div.container-xxl.container-fluid.py-4 > div:nth-child(3) > div.col-12.col-xl-8.main-content > div.row.cards > div:nth-child(1) > div > div > div > div:nth-child(4) > div > div.text-end > a",
              (el) => el.href
            );
            await page.goto(href);
            return;
          }
        } catch {
          await takeScreenShot();
          if (global.visualHeadless) {
            return;
          } else {
            await page.browser().close();
            process.exit(0);
          }
        }
      }
      break;
    case "packages":
      const packagesLabelSelector =
        "#choose-package > div.container-xxl.container-fluid.py-4 > div.mt-1 > p:nth-child(2)";
      await page.waitForSelector(packagesLabelSelector);
      await page.$eval(
        packagesLabelSelector,
        (el, g) => (el.textContent = JSON.stringify(g, null, 2)),
        global.submissionGorilla
      );
      await util.commander(page, {
        controller: {
          selector:
            "#choose-package > div.container-xxl.container-fluid.py-4 > div.mt-1 > p:nth-child(3)",
          title: "Unlock Packages",
          arabicTitle: "فتح الباقات",
          name: "revealpackages",
          action: async () => {
            await page.evaluate(() => {
              document
                .querySelectorAll(".overlay-disabled")
                .forEach((element) => {
                  element.classList.remove("overlay-disabled");
                });
            });
          },
        },
      });
      break;
    case "package-summary":
      if (global.submissionGorilla?.package) {
        const packageId = global.submissionGorilla.package.split("/").pop();
        console.log(
          "🚀 ~ file: nsh.js ~ line 139 ~ onContentLoaded ~ packageId",
          packageId
        );
        await page.goto(
          `https://hajj.nusuk.sa/package/${packageId}/booking/rooms/configure`
        );
        return;
      }
      break;
    case "configure-package":
      if (global.submissionGorilla?.makkah) {
        const makkahBeds = global.submissionGorilla.makkah.split(",");
        const makkahSingle = makkahBeds[0];
        const makkahDouble = makkahBeds[1];
        const makkahTriple = makkahBeds[2];
        let makkahQuad = makkahBeds[3];
        await configureBeds(
          makkahSingle,
          passenger,
          "#divMakkahWrapper > div:nth-child(1) > div.px-2.fs_12.d-flex.justify-content-center.quantity-controls.mt-2.mt-lg-1 > div > button.btn.border-0.bg-lightgrey.p-0.rounded-1.ms-2.add-quantity"
        );
        await configureBeds(
          makkahDouble,
          passenger,
          "#divMakkahWrapper > div:nth-child(2) > div.px-2.fs_12.d-flex.justify-content-center.quantity-controls.mt-2.mt-lg-1 > div > button.btn.border-0.bg-lightgrey.p-0.rounded-1.ms-2.add-quantity"
        );
        await configureBeds(
          makkahTriple,
          passenger,
          "#divMakkahWrapper > div:nth-child(3) > div.px-2.fs_12.d-flex.justify-content-center.quantity-controls.mt-2.mt-lg-1 > div > button.btn.border-0.bg-lightgrey.p-0.rounded-1.ms-2.add-quantity"
        );
        await configureBeds(
          makkahQuad,
          passenger,
          "#divMakkahWrapper > div:nth-child(4) > div.px-2.fs_12.d-flex.justify-content-center.quantity-controls.mt-2.mt-lg-1 > div > button.btn.border-0.bg-lightgrey.p-0.rounded-1.ms-2.add-quantity"
        );
        // apply the same to shifting
        await configureBeds(
          makkahSingle,
          passenger,
          "#divMakkahShiftingWrapper > div:nth-child(1) > div.px-2.fs_12.d-flex.justify-content-center.quantity-controls.mt-2.mt-lg-1 > div > button.btn.border-0.bg-lightgrey.p-0.rounded-1.ms-2.add-quantity"
        );
        await configureBeds(
          makkahDouble,
          passenger,
          "#divMakkahShiftingWrapper > div:nth-child(2) > div.px-2.fs_12.d-flex.justify-content-center.quantity-controls.mt-2.mt-lg-1 > div > button.btn.border-0.bg-lightgrey.p-0.rounded-1.ms-2.add-quantity"
        );
        await configureBeds(
          makkahTriple,
          passenger,
          "#divMakkahShiftingWrapper > div:nth-child(3) > div.px-2.fs_12.d-flex.justify-content-center.quantity-controls.mt-2.mt-lg-1 > div > button.btn.border-0.bg-lightgrey.p-0.rounded-1.ms-2.add-quantity"
        );
        await configureBeds(
          makkahQuad,
          passenger,
          "#divMakkahShiftingWrapper > div:nth-child(4) > div.px-2.fs_12.d-flex.justify-content-center.quantity-controls.mt-2.mt-lg-1 > div > button.btn.border-0.bg-lightgrey.p-0.rounded-1.ms-2.add-quantity"
        );
      } else {
        await configureBeds(
          "*",
          passenger,
          "#divMakkahWrapper > div:nth-child(4) > div.px-2.fs_12.d-flex.justify-content-center.quantity-controls.mt-2.mt-lg-1 > div > button.btn.border-0.bg-lightgrey.p-0.rounded-1.ms-2.add-quantity"
        );
        await configureBeds(
          "*",
          passenger,
          "#divMakkahShiftingWrapper > div:nth-child(4) > div.px-2.fs_12.d-flex.justify-content-center.quantity-controls.mt-2.mt-lg-1 > div > button.btn.border-0.bg-lightgrey.p-0.rounded-1.ms-2.add-quantity"
        );
      }
      if (global.submissionGorilla?.madinah) {
        const madinahBeds = global.submissionGorilla.madinah.split(",");
        const madinahSingle = madinahBeds[0];
        const madinahDouble = madinahBeds[1];
        const madinahTriple = madinahBeds[2];
        let madinahQuad = madinahBeds[3];
        await configureBeds(
          madinahSingle,
          passenger,
          "#divMadinahWrapper > div:nth-child(1) > div.px-2.fs_12.d-flex.justify-content-center.quantity-controls.mt-2.mt-lg-1 > div > button.btn.border-0.bg-lightgrey.p-0.rounded-1.ms-2.add-quantity"
        );
        await configureBeds(
          madinahDouble,
          passenger,
          "#divMadinahWrapper > div:nth-child(2) > div.px-2.fs_12.d-flex.justify-content-center.quantity-controls.mt-2.mt-lg-1 > div > button.btn.border-0.bg-lightgrey.p-0.rounded-1.ms-2.add-quantity"
        );
        await configureBeds(
          madinahTriple,
          passenger,
          "#divMadinahWrapper > div:nth-child(3) > div.px-2.fs_12.d-flex.justify-content-center.quantity-controls.mt-2.mt-lg-1 > div > button.btn.border-0.bg-lightgrey.p-0.rounded-1.ms-2.add-quantity"
        );
        await configureBeds(
          madinahQuad,
          passenger,
          "#divMadinahWrapper > div:nth-child(4) > div.px-2.fs_12.d-flex.justify-content-center.quantity-controls.mt-2.mt-lg-1 > div > button.btn.border-0.bg-lightgrey.p-0.rounded-1.ms-2.add-quantity"
        );
      } else {
        await configureBeds(
          "*",
          passenger,
          "#divMadinahWrapper > div:nth-child(4) > div.px-2.fs_12.d-flex.justify-content-center.quantity-controls.mt-2.mt-lg-1 > div > button.btn.border-0.bg-lightgrey.p-0.rounded-1.ms-2.add-quantity"
        );
      }
      await takeScreenShot();
      await page.waitForSelector(
        "#roomingConfig > div > div > div.page-container.px-4.pt-4.px-xl-5.pt-md-5 > div.row.mt-4 > div > div.stepper-container > div.mt-lg-4.pt-4.px-3.px-lg-0 > div > button"
      );
      await page.click(
        "#roomingConfig > div > div > div.page-container.px-4.pt-4.px-xl-5.pt-md-5 > div.row.mt-4 > div > div.stepper-container > div.mt-lg-4.pt-4.px-3.px-lg-0 > div > button"
      );
      await new Promise((resolve) => setTimeout(resolve, 2000));
      try {
        const modal = await page.$(
          `body > div.swal-overlay.swal-overlay--show-modal > div`
        );
        if (modal) {
          await page.click(
            "body > div.swal-overlay.swal-overlay--show-modal > div > div.swal-footer > div > button"
          );
        }
      } catch { }
      // find this cart selector and get the href and visit it
      // body > header > nav > div > div.d-flex.align-items-center.d-lg-none > div > div > div > div > a.btn.btn-main.x-small.d-block.d-sm-inline-block.d-md-block.px-1.w-100.py-2

      try {
        const href = await page.$eval(
          "body > header > nav > div > div.d-flex.align-items-center.d-lg-none > div > div > div > div > a.btn.btn-main.x-small.d-block.d-sm-inline-block.d-md-block.px-1.w-100.py-2",
          (el) => el.href
        );
        await page.goto(href);
      } catch { }
      break;
    case "additional-services":
      await page.click(
        "#roomingConfig > div > div > div.page-container.px-4.pt-4.px-xl-5.pt-md-5 > div.row.mt-4 > div > div > div.mt-lg-4.pt-4.px-3.px-lg-0 > div > button"
      );
      if (global.headless || global.visualHeadless) {
        if (global.visualHeadless) {
          return;
        } else {
          await page.browser().close();
          process.exit(0);
        }
      }
      break;
    case "configure-additional-services":
      await page.click(
        "#roomingConfig > div > div > div.page-container.px-4.pt-4.px-xl-5.pt-md-5 > div.row.mt-4 > div > div > div.mt-lg-4.pt-4.px-3.px-lg-0 > div > button"
      );
      break;
    case "configure-flights":
      if (global.headless || global.visualHeadless) {
        try {
          const noFlightsAvailable = await page.$eval(
            "#frmSaveFlightContract > div > div > div > p",
            (el) => el.innerText
          );
          if (noFlightsAvailable.includes("no flights available")) {
            await takeScreenShot();
            await kea.updatePassenger(
              data.system.accountId,
              passenger.passportNumber,
              {
                mofaNumber: `NO-FLIGHTS-${moment().format("DD-MMM-YY")}`,
                "submissionData.nsh.status": "Rejected",
                "submissionData.nsh.rejectionReason": "No flights available",
              }
            );
            if (global.visualHeadless) {
              await page.click(
                "#roomingConfig > div > div > div.page-container.px-4.pt-4.px-xl-5.pt-md-5 > div.row.mt-4 > div > div.mt-5.mb-4 > div > div > div > button"
              );
              return;
            } else {
              await page.browser().close();
              process.exit(0);
            }
          }
        } catch { }
      }
      break;
    case "configure-transportation":
    case "configure-transportations":
      await page.click("#nextButton");
      break;
    case "save-configuration":
      if (global.headless || global.visualHeadless) {
        if (global.submissionGorilla?.pay) {
          let walletBalance = -1;
          try {
            const walletBalanceRaw = await page.$eval(
              "#purchaseDetailsDiv > div.purchase-details > div.total-area > div.row.mt-3 > div > div > div > div.col.text-end.total-price > span",
              (el) => el.textContent
            );
            walletBalance = parseFloat(
              walletBalanceRaw.replace("SAR", "").replaceAll(",", "").trim()
            );
          } catch { }
          const totalPriceRaw = await page.$eval(
            "#purchaseDetailsDiv > div.purchase-details > div.total-area > div:nth-child(4) > div.col.text-end.total-price > span",
            (el) => el.textContent
          );
          console.log(
            "🚀 ~ file: nsh.js ~ line 139 ~ onContentLoaded ~ totalPriceRaw",
            totalPriceRaw
          );
          const totalPrice = parseFloat(
            totalPriceRaw.replace("SAR", "").replaceAll(",", "").trim()
          );
          await takeScreenShot();
          if (walletBalance >= totalPrice) {
            console.log(
              "Wallet balance is sufficient to pay",
              walletBalance,
              ">=",
              totalPrice
            );
            await provokeMaleGorilla();
          } else {
            if (walletBalance === -1) {
              try {
                const reasonWalletBalance = await page.$eval(
                  "#roomingConfig > div > div > div.page-container.px-4.pt-4.px-xl-5.pt-md-5 > div.row.mt-4 > div > div.alert.alert-primary.mt-4.py-2.px-3.rounded-2 > div > div > div > div > div.ms-3 > small > span",
                  (el) => el.textContent
                );
                await kea.updatePassenger(
                  data.system.accountId,
                  passenger.passportNumber,
                  {
                    mofaNumber: `NO-CAPACITY-${moment().format("DD-MMM-YY")}`,
                    "submissionData.nsh.status": "Rejected",
                    "submissionData.nsh.rejectionReason": reasonWalletBalance,
                  }
                );
              } catch { }
            } else {
              await kea.updatePassenger(
                data.system.accountId,
                passenger.passportNumber,
                {
                  mofaNumber: `NO-WALLET-${moment().format("DD-MMM-YY")}`,
                  "submissionData.nsh.status": "Rejected",
                  "submissionData.nsh.rejectionReason":
                    "Unable to find the wallet balance in save-configuration page",
                }
              );
            }
            if (global.visualHeadless) {
              return;
            } else {
              await page.browser().close();
              process.exit(0);
            }
          }
        }
      }
      break;
    case "remittances":
      const found = await page.evaluate(() => {
        const rows = document.querySelectorAll(
          "body > main > div > div > div > div.profile-container.theContent.p-4.p-md-5 > div > div:nth-child(3) > div > div.table-responsive > table > tbody tr"
        );
        for (let row of rows) {
          const cells = row.querySelectorAll("td");
          for (let cell of cells) {
            if (cell.textContent.includes("Purchase package")) {
              return true; // If the text is found, return true
            }
          }
        }
        return false; // If not found in any cell
      });
      if (found) {
        console.log("Package has been purchased");
        await takeScreenShot();
        await kea.updatePassenger(
          data.system.accountId,
          passenger.passportNumber,
          {
            mofaNumber: `Purchased-${moment().format("DD-MMM-YY")}`,
            "submissionData.nsh.status": "Rejected",
            "submissionData.nsh.rejectionReason": "Package has been purchased",
          }
        );
        if (global.visualHeadless) {
          return;
        } else {
          await page.browser().close();
          process.exit(0);
        }
      }
      global.submissionGorilla = null;
      break;
    case "purchase-result":
      // wait for confirmed then exit
      try {
        await page.waitForSelector("#booking-result-6 > div > div > h4");
        await takeScreenShot();
        await kea.updatePassenger(
          data.system.accountId,
          passenger.passportNumber,
          {
            mofaNumber: `Purchased-${moment().format("DD-MMM-YY")}`,
            "submissionData.nsh.status": "Submitted",
          }
        );
        await page.browser().close();
        process.exit(0);
      } catch { }

      break;
    case "agree-flight":
      await util.clickWhenReady(
        "#__next > div > div > div > main > div.MuiContainer-root.MuiContainer-maxWidthLg.muiltr-1qsxih2 > form > div.MuiGrid-root.MuiGrid-container.muiltr-1d3bbye > div > div:nth-child(1) > div:nth-child(1) > label > div > span > input",
        page
      );
      await util.clickWhenReady(
        "#__next > div > div > div > main > div.MuiContainer-root.MuiContainer-maxWidthLg.muiltr-1qsxih2 > form > div.MuiGrid-root.MuiGrid-container.jss1381.muiltr-8rnkcc > div.MuiGrid-root.MuiGrid-container.MuiGrid-item.MuiGrid-grid-xs-6.muiltr-1l2zjop > button",
        page
      );
      break;
    default:
      break;
  }
}

async function checkCanPay() {
  if (global.submissionGorilla?.pay) {
    const passenger = data.travellers[util.getSelectedTraveler()];
    try {
      const walletBalanceSelector =
        "body > main > div.container-xxl.container-fluid.py-4 > div:nth-child(3) > div.col-12.col-xl-8.main-content > div.row.cards > div.col-12.col-md-6.active-card.mb-2 > div > div.mt-0 > h4";
      try {
        await page.waitForSelector(walletBalanceSelector);
      } catch {
        await takeScreenShot();
        await kea.updatePassenger(
          data.system.accountId,
          passenger.passportNumber,
          {
            mofaNumber: `NO-WALLET-${moment().format("DD-MMM-YY")}`,
            "submissionData.nsh.status": "Rejected",
            "submissionData.nsh.rejectionReason": "No Wallet balance found",
          }
        );
        return false;
      }
      const dashboardBalanceRaw = await page.$eval(
        walletBalanceSelector,
        (el) => el.textContent
      );
      const dashboardWalletBalance = parseFloat(
        dashboardBalanceRaw.replace("SAR", "").replace(",", "").trim()
      );
      const dashboardTotalPriceSelector =
        "body > main > div.container-xxl.container-fluid.py-4 > div:nth-child(3) > div.col-12.col-xl-8.main-content > div.row.cards > div:nth-child(1) > div > div > div > div:nth-child(4) > div > div.booking-price > h6 > span.font-bold.package-price.text-uppercase";
      try {
        await page.waitForSelector(dashboardTotalPriceSelector);
      } catch {
        await takeScreenShot();
        await kea.updatePassenger(
          data.system.accountId,
          passenger.passportNumber,
          {
            mofaNumber: `NO-PKG-${moment().format("DD-MMM-YY")}`,
            "submissionData.nsh.status": "Rejected",
            "submissionData.nsh.rejectionReason": "No Package selected",
          }
        );
        return false;
      }

      const dashboardTotalPriceRaw = await page.$eval(
        dashboardTotalPriceSelector,
        (el) => el.textContent
      );
      const dashboardTotalPrice = parseFloat(
        dashboardTotalPriceRaw.replace("SAR", "").replace(",", "").trim()
      );
      console.log(
        "🚀 ~ file: nsh.js ~ line 139 ~ onContentLoaded ~ dashboardTotalPrice",
        dashboardTotalPrice
      );
      console.log(
        "🚀 ~ file: nsh.js ~ line 139 ~ onContentLoaded ~ dashboardWalletBalance",
        dashboardWalletBalance
      );
      if (dashboardWalletBalance < dashboardTotalPrice) {
        await takeScreenShot();
        await kea.updatePassenger(
          data.system.accountId,
          passenger.passportNumber,
          {
            mofaNumber: `NSF-${moment().format("DD-MMM-YY")}`,
            "submissionData.nsh.status": "Rejected",
            "submissionData.nsh.rejectionReason":
              "Wallet balance is not enough to pay",
          }
        );
        await page.goto("https://hajj.nusuk.sa/wallet/remittances");
        await new Promise((resolve) => setTimeout(resolve, 5000)); // wait long enough untill remittances page is loaded
        return false;
      } else {
        await kea.updatePassenger(
          data.system.accountId,
          passenger.passportNumber,
          {
            mofaNumber: `OK-${moment().format("DD-MMM-YY")}`,
          }
        );
        return true;
      }
    } catch { }
  }

  return false;
}
async function provokeMaleGorilla() {
  if (!global.submissionGorilla?.pay) {
    return;
  }
  await takeScreenShot();
  const purchasePackageSelector = "#btnProcessBooking";
  try {
    await page.waitForSelector(purchasePackageSelector);
  } catch (error) {
    if (error.name !== "TimeoutError") throw error;
    console.log("'Purchase Package' button not found.");
    const passenger = data.travellers[util.getSelectedTraveler()];
    await kea.updatePassenger(data.system.accountId, passenger.passportNumber, {
      mofaNumber: `NO-BTN-${moment().format("DD-MMM-YY")}`,
      "submissionData.nsh.status": "Rejected",
      "submissionData.nsh.rejectionReason": "Purchase button not present",
    });
    global.submissionGorilla = null;
    return;
  }
  await solveTurnstile({
    page,
    scopeSelector: purchasePackageSelector,
    captchaOptions: { signal: registerCaptchaAbortController.signal },
  });
  await page.click(purchasePackageSelector);
  console.log("Clicked 'Purchase Package' button.");

  // for (let i = 0; i < 20; i++) {
  //   const gorilla = kea.getGorilla();
  //   console.log("🚀 ~ file: nsh.js ~ line 139 ~ onContentLoaded ~ gorilla", gorilla);
  //   if (gorilla) {
  //     await gorillaHandler(gorilla);
  //     break;
  //   }
  //   await new Promise(resolve => setTimeout(resolve, 30000));

  // }
}
async function configureBeds(bedCount, passenger, selector) {
  try {
    const disabledSelector = `${selector}.disabled`;

    // Check if the "disabled" selector is present
    const isDisabled = await page.$(disabledSelector);
    if (isDisabled) {
      console.log("Button is disabled. Exiting function.");
    }
  } catch { }
  try {
    if (bedCount) {
      let bedCountInt = 0;
      if (bedCount === "*") {
        bedCountInt = (passenger.companionsCount ?? 0) + 1;
      } else {
        bedCountInt = parseInt(bedCount, 10); // Ensure roomCount is parsed as an integer
      }
      for (let i = 0; i < bedCountInt; i++) {
        // Use $eval with proper logic to click the button
        await page.$eval(selector, (el) => {
          if (el) {
            el.click();
          } else {
            console.error("Element not found for selector:", selector);
          }
        });

        // Wait 1 second between clicks to mimic natural interaction
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
  } catch { }
}

const gorillaMemory = {};
function isNusukHomeUrl(url) {
  try {
    const currentUrl = new URL(url);
    const homeUrl = new URL(URLS.HOME);
    const home2Url = new URL(URLS.HOME2);
    return (
      currentUrl.origin === homeUrl.origin &&
      [homeUrl.pathname, home2Url.pathname].some(
        (pathname) => pathname.toLowerCase() === currentUrl.pathname.toLowerCase()
      )
    );
  } catch {
    return false;
  }
}

function cookieNameMatchesPattern(name, pattern) {
  const escapedPattern = pattern
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*");
  return new RegExp(`^${escapedPattern}$`).test(name);
}

function isNusukCookie(cookie) {
  const domain = cookie.domain.replace(/^\./, "").toLowerCase();
  return domain === "nusuk.sa" || domain.endsWith(".nusuk.sa");
}

function getMatchingNusukCookies(cookies, pattern) {
  return cookies.filter(
    (cookie) =>
      isNusukCookie(cookie) &&
      cookieNameMatchesPattern(cookie.name, pattern)
  );
}

async function getNusukCookiesMatchingPattern(session, pattern) {
  const { cookies } = await session.send("Network.getAllCookies");
  return getMatchingNusukCookies(cookies, pattern);
}

function formatCookieTimeRemaining(remainingMilliseconds) {
  if (remainingMilliseconds <= 0) {
    return "0ms (expired)";
  }

  let remaining = Math.ceil(remainingMilliseconds);
  const days = Math.floor(remaining / 86_400_000);
  remaining %= 86_400_000;
  const hours = Math.floor(remaining / 3_600_000);
  remaining %= 3_600_000;
  const minutes = Math.floor(remaining / 60_000);
  remaining %= 60_000;
  const seconds = Math.floor(remaining / 1_000);
  const milliseconds = remaining % 1_000;
  return `${days}d ${hours}h ${minutes}m ${seconds}s ${milliseconds}ms`;
}

function getCookieExpirationDisplay(cookie, now = Date.now()) {
  if (cookie.session) {
    return {
      expires: "No fixed expiry (session cookie)",
      remaining: "Not applicable",
    };
  }
  if (!Number.isFinite(cookie.expires) || cookie.expires <= 0) {
    return { expires: "Unknown", remaining: "Unknown" };
  }

  const expiresAt = cookie.expires * 1_000;
  const expirationDate = new Date(expiresAt);
  if (!Number.isFinite(expiresAt) || Number.isNaN(expirationDate.getTime())) {
    return { expires: "Unknown", remaining: "Unknown" };
  }

  return {
    expires: new Intl.DateTimeFormat(undefined, {
      year: "numeric",
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      fractionalSecondDigits: 3,
    }).format(expirationDate),
    remaining: formatCookieTimeRemaining(expiresAt - now),
  };
}

async function inspectCookiesMatchingPattern(pattern) {
  const session = await page.target().createCDPSession();
  try {
    const cookies = await getNusukCookiesMatchingPattern(session, pattern);
    if (!cookies.length) {
      return `Inspection complete. No Nusuk cookies match ${pattern}.`;
    }

    return [
      `Inspection complete. Nusuk cookies matching ${pattern} ` +
        `(${cookies.length}).`,
      "Cookie values are redacted; only value length and metadata are shown.",
      ...cookies.map((cookie) => {
        const expiry = getCookieExpirationDisplay(cookie);
        return [
          `${cookie.name} (${cookie.domain}${cookie.path || "/"})`,
          `value: [REDACTED; ${cookie.value.length} characters]`,
          `Secure: ${Boolean(cookie.secure)}`,
          `HttpOnly: ${Boolean(cookie.httpOnly)}`,
          `SameSite: ${cookie.sameSite || "unspecified"}`,
          `Expires (local time): ${expiry.expires}`,
          `Time remaining: ${expiry.remaining}`,
        ].join(" | ");
      }),
    ].join("\n");
  } finally {
    await session.detach();
  }
}

async function deleteNusukCookies(session, pattern) {
  const matchingCookies = await getNusukCookiesMatchingPattern(
    session,
    pattern
  );
  for (const cookie of matchingCookies) {
    await session.send("Network.deleteCookies", {
      name: cookie.name,
      domain: cookie.domain,
      path: cookie.path,
      ...(cookie.partitionKey ? { partitionKey: cookie.partitionKey } : {}),
    });
  }
  return matchingCookies;
}

async function deleteCookiesMatchingPattern(pattern) {
  const session = await page.target().createCDPSession();
  try {
    const matchingCookies = await deleteNusukCookies(session, pattern);
    const remainingMatches = await getNusukCookiesMatchingPattern(
      session,
      pattern
    );
    if (remainingMatches.length) {
      throw new Error(
        `Failed to delete ${remainingMatches.length} Nusuk cookie(s) matching ${pattern}`
      );
    }
    console.log(
      `[NSH] Deleted ${matchingCookies.length} Nusuk cookie(s) matching ${pattern}`
    );
    return matchingCookies.length;
  } finally {
    await session.detach();
  }
}

function getCookieSnapshotPath(pattern) {
  const patternHash = crypto
    .createHash("sha256")
    .update(pattern)
    .digest("hex")
    .slice(0, 16);
  return getPath(`nsh-cookie-snapshot-${patternHash}.json`);
}

async function saveCookiesMatchingPattern(pattern) {
  const session = await page.target().createCDPSession();
  try {
    const cookies = await getNusukCookiesMatchingPattern(session, pattern);
    const snapshot = {
      version: 1,
      pattern,
      savedAt: new Date().toISOString(),
      cookies,
    };
    const snapshotPath = getCookieSnapshotPath(pattern);
    fs.writeFileSync(snapshotPath, JSON.stringify(snapshot, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
    fs.chmodSync(snapshotPath, 0o600);
    console.log(
      `[NSH] Saved ${cookies.length} Nusuk cookie(s) matching ${pattern}`
    );
    return cookies.length;
  } finally {
    await session.detach();
  }
}

function toCookieRestoreParams(cookie) {
  const params = {
    name: cookie.name,
    value: cookie.value,
    domain: cookie.domain,
    path: cookie.path || "/",
    secure: Boolean(cookie.secure),
    httpOnly: Boolean(cookie.httpOnly),
  };
  if (cookie.sameSite) params.sameSite = cookie.sameSite;
  if (cookie.priority) params.priority = cookie.priority;
  if (cookie.sameParty !== undefined) params.sameParty = cookie.sameParty;
  if (cookie.partitionKey) params.partitionKey = cookie.partitionKey;
  if (
    !cookie.session &&
    Number.isFinite(cookie.expires) &&
    cookie.expires > 0
  ) {
    params.expires = cookie.expires;
  }
  return params;
}

async function restoreCookiesMatchingPattern(pattern) {
  const snapshotPath = getCookieSnapshotPath(pattern);
  if (!fs.existsSync(snapshotPath)) {
    throw new Error(
      `No saved Nusuk cookie snapshot exists for pattern ${pattern}`
    );
  }
  const snapshot = JSON.parse(fs.readFileSync(snapshotPath, "utf8"));
  if (
    snapshot?.version !== 1 ||
    snapshot.pattern !== pattern ||
    !Array.isArray(snapshot.cookies) ||
    snapshot.cookies.some(
      (cookie) =>
        !cookie ||
        typeof cookie.name !== "string" ||
        typeof cookie.value !== "string" ||
        !isNusukCookie(cookie) ||
        !cookieNameMatchesPattern(cookie.name, pattern)
    )
  ) {
    throw new Error(`Invalid Nusuk cookie snapshot for pattern ${pattern}`);
  }

  const session = await page.target().createCDPSession();
  try {
    await deleteNusukCookies(session, pattern);
    for (const cookie of snapshot.cookies) {
      const result = await session.send(
        "Network.setCookie",
        toCookieRestoreParams(cookie)
      );
      if (result.success === false) {
        throw new Error(
          `Browser rejected a saved Nusuk cookie matching ${pattern}`
        );
      }
    }

    const restoredCookies = await getNusukCookiesMatchingPattern(
      session,
      pattern
    );
    const missingCookies = snapshot.cookies.filter(
      (savedCookie) =>
        !restoredCookies.some(
          (restoredCookie) =>
            restoredCookie.name === savedCookie.name &&
            restoredCookie.domain === savedCookie.domain &&
            restoredCookie.path === savedCookie.path &&
            restoredCookie.value === savedCookie.value
        )
    );
    if (missingCookies.length) {
      throw new Error(
        `Failed to restore ${missingCookies.length} Nusuk cookie(s) matching ${pattern}`
      );
    }
    console.log(
      `[NSH] Restored ${snapshot.cookies.length} Nusuk cookie(s) matching ${pattern}`
    );
    return snapshot.cookies.length;
  } finally {
    await session.detach();
  }
}

async function executeGorillaCookieAction(action) {
  switch (action.operation) {
    case "inspect":
      return inspectCookiesMatchingPattern(action.pattern);
    case "delete":
      return deleteCookiesMatchingPattern(action.pattern);
    case "save":
      return saveCookiesMatchingPattern(action.pattern);
    case "restore":
      return restoreCookiesMatchingPattern(action.pattern);
    default:
      throw new Error(
        `Unsupported Gorilla cookie operation: ${action.operation}`
      );
  }
}

function getCookieActionTitles(action) {
  if (typeof action.name === "string" && action.name.trim()) {
    return { title: action.name, arabicTitle: "" };
  }

  const labels = {
    inspect: ["Inspect cookies", "عرض ملفات الارتباط"],
    delete: ["Delete cookies", "حذف ملفات الارتباط"],
    save: ["Save cookie snapshot", "حفظ نسخة ملفات الارتباط"],
    restore: ["Restore cookie snapshot", "استعادة نسخة ملفات الارتباط"],
  };
  const [englishTitle, arabicTitle] = labels[action.operation];
  return {
    title: `${englishTitle}: ${action.pattern}`,
    arabicTitle: `${arabicTitle}: ${action.pattern}`,
  };
}

function createGorillaCookieButton(action, index) {
  const titles = getCookieActionTitles(action);
  const confirmations = {
    inspect: ["", ""],
    delete: [
      `Delete all Nusuk cookies matching ${action.pattern}?`,
      `حذف جميع ملفات ارتباط نسك المطابقة لـ ${action.pattern}؟`,
    ],
    save: [
      `Save or replace the local snapshot of Nusuk cookies matching ${action.pattern}?`,
      `حفظ أو استبدال النسخة المحلية لملفات ارتباط نسك المطابقة لـ ${action.pattern}؟`,
    ],
    restore: [
      `Replace current Nusuk cookies matching ${action.pattern} with the saved snapshot?`,
      `استبدال ملفات ارتباط نسك الحالية المطابقة لـ ${action.pattern} بالنسخة المحفوظة؟`,
    ],
  }[action.operation];
  return {
    name: `gorillaCookie${action.operation}${index + 1}`,
    ...titles,
    confirmationMessage: confirmations[0],
    arabicConfirmationMessage: confirmations[1],
    cancelledTitle: "Action cancelled | تم إلغاء الإجراء",
    workingTitle: `${titles.title}... | جارٍ التنفيذ...`,
    completedTitle: `${titles.title} completed | اكتمل: ${titles.arabicTitle}`,
    errorTitle: `${titles.title} failed; retry | فشل: ${titles.arabicTitle}`,
    displayResult: action.operation === "inspect",
    repeatable: true,
    action: async () => {
      console.log(
        `[NSH] Executing Gorilla cookie ${action.operation} for ${action.pattern}`
      );
      return executeGorillaCookieAction(action);
    },
  };
}

function getGorillaCookieActions() {
  return getGorillaConfigs().flatMap((gorilla) =>
    (Array.isArray(gorilla?.actions) ? gorilla.actions : []).flatMap(
      (action) => {
        const type = String(action?.type || "").toLowerCase();
        const operation = String(
          action?.operation || action?.action || ""
        ).toLowerCase();
        if (
          type !== "cookie" ||
          !["inspect", "delete", "save", "restore"].includes(operation) ||
          typeof action.pattern !== "string" ||
          !action.pattern.length
        ) {
          return [];
        }
        return [{ ...action, operation }];
      }
    )
  );
}

function getGorillaConfigs() {
  const submission = global.submissionGorilla;
  if (Array.isArray(submission)) {
    const directCookieActions = submission.filter(
      (entry) =>
        String(entry?.type || "").toLowerCase() === "cookie" &&
        !Array.isArray(entry?.actions)
    );
    if (directCookieActions.length) {
      return [
        ...submission.filter((entry) => !directCookieActions.includes(entry)),
        { actions: directCookieActions },
      ];
    }
    return submission;
  }
  if (Array.isArray(submission?.gorillas)) {
    return submission.gorillas;
  }
  if (Array.isArray(submission?.configs)) {
    return submission.configs;
  }
  return Array.isArray(submission?.actions) ? [submission] : [];
}

function getGorillaScriptDiagnostic() {
  const configs = getGorillaConfigs();
  const actions = configs.flatMap((config) =>
    Array.isArray(config?.actions) ? config.actions : []
  );
  const cookieActions = actions.filter(
    (action) => String(action?.type || "").toLowerCase() === "cookie"
  );
  const supportedActions = getGorillaCookieActions();
  const scriptType = Array.isArray(global.submissionGorilla)
    ? "array"
    : global.submissionGorilla === null
      ? "null"
      : typeof global.submissionGorilla;

  return [
    "No cookie action buttons were created.",
    `Parsed Gorilla value: ${scriptType}; configurations: ${configs.length}; actions: ${actions.length}; cookie actions: ${cookieActions.length}; supported buttons: ${supportedActions.length}.`,
    "Retrieved Gorilla script:",
    formatGorillaScriptForDisplay(),
  ].join("\n");
}

function formatGorillaScriptForDisplay() {
  const script = data?.system?.gorillaScript;
  if (typeof script === "string") {
    if (!script.trim()) {
      return "(No Gorilla script was supplied.)";
    }
    try {
      return JSON.stringify(JSON.parse(script), null, 2);
    } catch {
      return script;
    }
  }
  return script == null
    ? "(No Gorilla script was supplied.)"
    : JSON.stringify(script, null, 2) || String(script);
}

async function takeScreenShot(elementSelector) {
  const passenger = data.travellers[util.getSelectedTraveler()]; // Get the current traveler
  // screen shot and save it as the visa picture
  let screenshotElement = await page.$("body");
  if (elementSelector) {
    screenshotElement = await page.$(elementSelector);
  }
  await new Promise((resolve) => setTimeout(resolve, 1000));
  // save screenshot to kea
  try {
    await util.screenShotToKea(
      screenshotElement,
      data.system.accountId,
      passenger,
      "Embassy"
    );
  } catch (error) { }
  await new Promise((resolve) => setTimeout(resolve, 1000));
}

async function gorillaHandler(gorillaConfig) {
  console.log(gorillaConfig);
  const actions = gorillaConfig?.actions;

  for (const [actionIndex, action] of actions.entries()) {
    const actionKey =
      action.id || `${gorillaConfig.regex || "unknown"}:${actionIndex}`;
    if (gorillaMemory[actionKey]) {
      continue;
    }
    gorillaMemory[actionKey] = true;
    if (action.goto) {
      await page.goto(action.goto);
      return;
    }
    if (action.type === "cookie") {
      continue;
    }
    if (action.timeout) {
      await new Promise((resolve) => setTimeout(resolve, action.timeout));
    }
    if (action.type) {
      await util.commit(
        page,
        [
          {
            selector: action.selector,
            value: () => action.type,
          },
        ],
        {}
      );
    }
    //TODO: check x selector and they will always start with // and check how to wait for it and how to find it and click it, is it always an array
    if (action.click) {
      if (action.wait) {
        if (selector.startsWith("//")) {
        } else {
          await page.waitForSelector(action.selector);
        }
      }
      if (selector.startsWith("//")) {
        const [element] = await page.$x(action.selector);
        await page.click(element);
      } else {
        await page.click(action.selector);
      }
    }
    if (action.screenshot) {
      await takeScreenShot();
    }
  }
}

async function handleDialogBox(passenger, saveReason = true) {
  try {
    // Define selectors for modal text, title, and the OK button
    const modalContentSelector =
      "body > div.swal-overlay.swal-overlay--show-modal > div > div.swal-text";
    const modalTitleSelector =
      "body > div.swal-overlay.swal-overlay--show-modal > div > div.swal-title";
    const okButtonSelector =
      "body > div.swal-overlay.swal-overlay--show-modal > div > div.swal-footer > div > button";

    // Wait for the OK button to appear (indicating the dialog is present)
    await page
      .waitForSelector(okButtonSelector, { timeout: 5000 })
      .catch(() => {
        console.warn("Dialog box did not appear.");
        return null;
      });

    // Check for text content
    const modalContent = await page
      .$eval(modalContentSelector, (e) => e.textContent.trim())
      .catch(() => null);

    // Check for title content if the text is empty
    const modalTitle = !modalContent
      ? await page
        .$eval(modalTitleSelector, (e) => e.textContent.trim())
        .catch(() => null)
      : null;

    // Determine the rejection reason
    const rejectionReason = modalContent || modalTitle;

    if (rejectionReason) {
      console.log(`Rejection Reason: ${rejectionReason}`);

      // Update passenger status and rejection reason
      if (
        rejectionReason.includes(
          "The applicant already has pending application"
        )
      ) {
        // close the browser and exit
        await kea.updatePassenger(
          data.system.accountId,
          passenger.passportNumber,
          {
            "submissionData.nsk.status": "Rejected",
            "submissionData.nsk.rejectionReason": rejectionReason,
            mofaNumber: `PENDING-${moment().format("DD-MMM-YY")}`,
          }
        );
        await page.browser().close();
        process.exit(0);
      } else {
        await kea.updatePassenger(
          data.system.accountId,
          passenger.passportNumber,
          {
            "submissionData.nsk.status": "Rejected",
            "submissionData.nsk.rejectionReason": rejectionReason,
          }
        );
      }
    } else {
      console.warn("No rejection reason found in the dialog box.");
      return null;
    }

    // Click the "OK" button to close the dialog
    await page.click(okButtonSelector);
    return rejectionReason;
  } catch (error) {
    console.error("Error handling dialog box:", error);
  }
}

function suggestEmail(selectedTraveler, companion = false) {
  const passenger = data.travellers[selectedTraveler];
  if (passenger.email) {
    return passenger.email.split("/")[0];
  }
  const domain = data.system.username.includes("@")
    ? data.system.username.split("@")[1]
    : data.system.username;
  const friendlyName = `${passenger.name.first}.${companion ? "companion." : ""
    }${passenger.passportNumber}@${domain}`
    .toLowerCase()
    .replace(/ /g, "");
  const email = friendlyName;
  return email;
}
// Function to generate a valid phone number
function suggestPhoneNumber(selectedTraveler) {
  const passenger = data.travellers[selectedTraveler];

  // If the traveler already has a mobile number, return it
  if (passenger.mobileNumber) {
    return passenger.mobileNumber;
  }

  // Get the USA area code 949 (as an example)
  const areaCode = "949";

  // Generate a valid phone number based on the current time
  let generatedPhoneNumber = generateSequentialPhoneNumber(areaCode);

  // Ensure the number fits the required length of 20
  if (generatedPhoneNumber.length <= 20) {
    return generatedPhoneNumber;
  }

  const suggestedPhoneNumber = generatedPhoneNumber.slice(0, 20);
  console.log(`Suggested phone number: ${suggestedPhoneNumber}`);
  // If too long, slice to fit within max length
  return suggestedPhoneNumber;
}

// Helper function to generate a sequential phone number based on the current date and time
function generateSequentialPhoneNumber(areaCode) {
  const now = new Date();
  const day = now.getDate().toString(); // Day in DD format
  const hour = now.getHours().toString().padStart(2, "0"); // Hour in HH format
  const minute = now.getMinutes().toString().padStart(2, "0"); // Minute in MM format
  const second = now.getSeconds().toString().padStart(2, "0"); // Second in SS format

  // Generate a number between 2 and 9 based on the current day
  const hashedDay = (day % 8) + 2; // Map the day (1-31) to a number between 2 and 9

  // Construct the full phone number (e.g., +19492911879)
  const phoneNumber = `+1${areaCode}${hashedDay}${hour}${minute}${second}`;

  return phoneNumber;
}
// TODO: Make it accept an array and recall itself in case of array. paralleize when possible
async function checkIfNotChecked(selector) {
  try {
    const isChecked = await page.$eval(selector, (el) => el.checked);
    if (isChecked) {
      return;
    }
    await page.evaluate((selector) => {
      const radioButton = document.querySelector(selector);
      radioButton.checked = true;
      radioButton.dispatchEvent(new Event("change"));
    }, selector);
  } catch (error) {
    // console.error("Error:", error);
  }
}

async function uncheckIfChecked(selector) {
  try {
    const isUnChecked = await page.$eval(selector, (el) => !el.checked);
    if (isUnChecked) {
      return;
    }
    await page.evaluate((selector) => {
      const radioButton = document.querySelector(selector);
      radioButton.checked = false;
      radioButton.dispatchEvent(new Event("change"));
    }, selector);
  } catch (error) {
    // console.error("Error:", error);
  }
}

async function loginOrRegister(selectedTraveler) {
  util.setSelectedTraveller(selectedTraveler);
  const passenger = data.travellers[selectedTraveler];
  if (passenger.email) {
    await page.goto(URLS.LOGIN);
    return;
  }

  // go to register
  await page.goto(URLS.SIGN_UP);
}

async function getOTPCode() {
  const passenger = data.travellers[util.getSelectedTraveler()];
  await page.$eval(
    "#otpForm > div.dga-input-field > label",
    (el, email) => (el.innerText = `${email.split("/")[0]}`),
    passenger.email || emailAddress || suggestEmail(util.getSelectedTraveler("nsh"))
  );
  if (!canGetCode(passenger.email || emailAddress || suggestPhoneNumber(util.getSelectedTraveler("nsh")), data.system.username)) {
    await util.infoMessage(page, "Manual code required or try again!");
    return;
  }

  // If the page contain the word Registration, then registration. If it contains "OTP Verification"
  const pageMode = await page.$eval(
    "#main-content > section > div > div > div.col-12.col-md-7.col-lg-5 > nav > ul > li:nth-child(2) > span",
    (el) => el.innerText
  );
  await page.$eval(
    "#otp-instructions",
    (el, email, fromString) =>
      (el.innerText = `${email.split("/")[0]} ${fromString}`),
    passenger.email || emailAddress || suggestEmail(util.getSelectedTraveler("nsh")),
    `from (admin@${data.system.username.replace("@", "")})`
  );
  try {
    if (pageMode.includes("Registration") || pageMode.includes("التسجيل")) {
      const code = await fetchOTPFromMailbox(
        getOTPEmailAddress((passenger.email || emailAddress || suggestEmail(util.getSelectedTraveler("nsh"))).split("/")[0]),
        global.adminEmailPassword,
        data.system.username.replace("@", ""),
        {
          fromEmail: NUSUK_FROM_EMAIL,
          subjects: ["Email Activation", "تفعيل البريد الالكتروني"],
          includeForwardSubjects: true,
          includeAdminMailboxRecipient: true,
          onlyUnseen: true,
          markSeen: true,
          mostRecentOnly: true,
          notBeforeDate: new Date(Date.now() - 60 * 1000),
          debug: verboseDebug,
        }
      );
      if (code) {
        await pasteOTPCode(code);
      }
    } else if (
      pageMode.includes("OTP Verification") ||
      pageMode.includes("التثبت من رمز التحقق")
    ) {
      const code = await fetchOTPFromMailbox(
        getOTPEmailAddress((passenger.email || emailAddress || suggestEmail(util.getSelectedTraveler("nsh"))).split("/")[0]),
        global.adminEmailPassword,
        data.system.username.replace("@", ""),
        {
          fromEmail: NUSUK_FROM_EMAIL,
          subjects: ["One Time Password", "رمز سري لمرة واحدة"],
          includeForwardSubjects: true,
          includeAdminMailboxRecipient: true,
          onlyUnseen: true,
          markSeen: true,
          mostRecentOnly: true,
          notBeforeDate: new Date(Date.now() - 60 * 1000),
          debug: verboseDebug,
        }
      );
      if (code) {
        await pasteOTPCode(code);
      }
    }
  } catch (e) {
    await util.infoMessage(page, "Manual code required or try again!");
  }
}

async function getCompanionOTPCode() {
  const passenger = data.travellers[util.getSelectedTraveler()];
  if (!canGetCode(passenger.email || emailAddress, data.system.username)) {
    await util.infoMessage(page, "Manual code required or try again!");
    return;
  }
  // If the page contain the word Registration, then registration. If it contains "OTP Verification"
  const pageMode = "OTP Verification";
  try {
    const code = await fetchOTPFromMailbox(
      getOTPEmailAddress((passenger.email || emailAddress).split("/")[0]),
      global.adminEmailPassword,
      data.system.username.replace("@", ""),
      {
        fromEmail: NUSUK_FROM_EMAIL,
        subjects: ["One Time Password", "رمز سري لمرة واحدة"],
        includeForwardSubjects: true,
        includeAdminMailboxRecipient: true,
        onlyUnseen: true,
        markSeen: true,
        mostRecentOnly: true,
        notBeforeDate: new Date(Date.now() - 60 * 1000),
        debug: verboseDebug,
      }
    );
    if (code) {
      await pasteOTPCodeCompanion(code);
    }
  } catch (e) {
    await util.infoMessage(page, "Manual code required!");
  }
}

// Utility function to handle country adjustments
function adjustCountryName(countryName) {
  // New logic: Change India to Canada
  if (countryName.toLowerCase().trim() === "india") {
    return "Canada";
  }
  return countryName;
}

// Function to find the nationality UUID
function getNationalityUUID(nationalities, countryName) {
  const adjustedCountryName = adjustCountryName(countryName);
  return nationalities.find(
    (n) =>
      n.name.toLowerCase().trim() === adjustedCountryName.toLowerCase().trim()
  )?.uuid;
}

async function addNewMember(selectedTraveler) {
  emailCodeCounter = 0;
  await util.setSelectedTraveller(selectedTraveler);
  const addCompanionSelector = "button[data-bs-target='#addFamilyMemberModal']";
  await util.clickWhenReady(addCompanionSelector, page);
  // wait for the popup to appear, then type the email address, also store the email address with the companion text in it
  const email = suggestEmail(selectedTraveler, true);
  await new Promise((resolve) => setTimeout(resolve, 1000));
  await page.waitForSelector("#AddMemberViewModel_Email");
  const passenger = data.travellers[selectedTraveler];
  passenger.email = email;
  emailAddress = email;

  await util.commit(
    page,
    [
      {
        selector: "#AddMemberViewModel_Email",
        value: () => email.split("/")[0],
      },
    ],
    {}
  );

  await util.clickWhenReady("#verifyEmailBtn", page);

  await util.commander(page, {
    controller: {
      selector: "#OTPModalMsg",
      title: "Get Code (Comp)",
      arabicTitle: "احصل عالرمز",
      name: "otp-companion",
      action: async () => {
        emailCodeCounter = 0;
        await getCompanionOTPCode();
      },
    },
  });

  await page.$eval(
    "#otp-inputs > input:nth-child(1)",
    (el, params) =>
      (el.innerText = `${params[0].split("/")[0]} from (admin@${params[1]})`),
    [passenger.email || emailAddress, data.system.username]
  );
  await getCompanionOTPCode();
  try {
    // Wait for the span with ID #emailVerifiedSpan to appear and have the text "Email verified"
    await page.waitForFunction(
      () => {
        const span = document.querySelector("#emailVerifiedSpan");
        return span && span.textContent.trim() === "Email verified";
      },
      { timeout: 120000 } // Set a timeout of 10 seconds (adjust as needed)
    );
    console.log("Email verified span is present and has the correct value.");
    await util.commit(
      page,
      [
        {
          selector: "#AddMemberViewModel_Relation",
          value: (row) =>
            row.gender === "Male"
              ? "27a4b628-0cf2-43b6-9364-053855f580c9"
              : "f8350217-d93d-4e7b-a68c-74766360e3f8",
        },
      ],
      passenger
    );
    await new Promise((resolve) => setTimeout(resolve, 3000));
    await page.click("#submitAddMember");
  } catch (error) {
    console.error(
      'Error: The "Email verified" span did not appear within the timeout period.',
      error
    );
  }
}
const usedCodes = {};
function codeUsed(code) {
  if (usedCodes[code]) {
    return true;
  }
  usedCodes[code] = true;
  return false;
}
async function signup_step1(selectedTraveler) {
  util.setSelectedTraveller(selectedTraveler);
  const passenger = data.travellers[selectedTraveler];
  emailAddress = suggestEmail(selectedTraveler);
  telephoneNumber = suggestPhoneNumber(selectedTraveler);
  // store temporarily in the passenger object
  passenger.email = emailAddress;
  passenger.mobileNumber = telephoneNumber;
  const nationality = getNationalityUUID(
    nationalities,
    data.system.country.name
  );

  await util.commit(
    page,
    [
      {
        selector: "#SignupViewModel_Email",
        value: (row) => emailAddress.split("/")[0],
      },
      {
        selector: "#SignupViewModel_CountryResidenceId",
        value: () => nationality,
      },
    ],
    passenger
  );
  //
  // wait for all javascript functions to execute
  await new Promise((resolve) => setTimeout(resolve, 1000));
  await checkIfNotChecked("#chkResidenceCountry");
  await checkIfNotChecked("#SignupViewModel_AgreeToTermsAndCondition");
  await checkIfNotChecked("#SignupViewModel_SubscribeToNewsLetter");
  await solveTurnstile({
    page,
    scopeSelector: "#SignupViewModel_Email",
    captchaOptions: { signal: registerCaptchaAbortController.signal },
  });
}

async function loginPassenger(selectedTraveler) {
  util.setSelectedTraveller(selectedTraveler);
  const url = await page.url();
  if (url.toLowerCase() !== URLS.LOGIN.toLowerCase()) {
    return;
  }


  const rawData = fs.readFileSync(getPath("data.json"), "utf-8");
  var data = JSON.parse(rawData);
  // const loginConfig = config.find(c => c.name === "login");
  // if (loginConfig?.controller) {
  //   try {
  //     await util.controller(page, loginConfig, data.travellers);
  //   } catch (error) {
  //     console.error("Error in login controller:", error);
  //   }
  // }
  const passenger = data.travellers[selectedTraveler];
  await new Promise((resolve) => setTimeout(resolve, 1000));
  await util.commit(
    page,
    [
      {
        selector: "#LogInViewModel_Email",
        value: (row) => (row.email || emailAddress || suggestEmail(selectedTraveler)).split("/")[0],
      },

      {
        selector: "#LogInViewModel_Password",
        value: (row) => getPassword(row),
      },
    ],
    passenger
  );

  await solveTurnstile({
    page,
    scopeSelector: "#LogInViewModel_Email",
    captchaOptions: { signal: loginCaptchaAbortController.signal },
  });

  // if (!loginCaptchaValue) {
  //   util.infoMessage(page, `Manual captcha required`);
  //   if ((loginRetries[selectedTraveler] || 0) < 3) {
  //     if (!loginRetries[selectedTraveler]) {
  //       loginRetries[selectedTraveler] = 0;
  //     }
  //     loginRetries[selectedTraveler] += 1;
  //     await loginPassenger(selectedTraveler);
  //   }
  // } else {
  //   util.infoMessage(page, `Login ...`);
  //   const loginButtonSelector =
  //     "body > main > div.signup > div > div.container-lg.container-fluid.position-relative.h-100 > div > div > div.row > div > form > input.btn.btn-main.mt-5.w-100";
  //   await util.clickWhenReady(loginButtonSelector, page);
  //   try {
  //     await page
  //       .waitForSelector(
  //         "body > div.swal-overlay.swal-overlay--show-modal > div > div.swal-text",
  //         { timeout: 2000 }
  //       )
  //       .catch(() => { });
  //     const loginFailedMessage = await page.$eval(
  //       "body > div.swal-overlay.swal-overlay--show-modal > div > div.swal-text",
  //       (el) => el.innerText
  //     );
  //     if (loginFailedMessage) {
  //       await kea.updatePassenger(
  //         data.system.accountId,
  //         passenger.passportNumber,
  //         {
  //           mofaNumber: `LOGIN-FAILED-${moment().format("DD-MMM-YY")}`,
  //           "submissionData.nsh.status": "Rejected",
  //           "submissionData.nsh.rejectionReason": loginFailedMessage,
  //         }
  //       );
  //       if (loginFailedMessage.includes("not verified")) {
  //         await page.click(
  //           "body > div.swal-overlay.swal-overlay--show-modal > div > div.swal-footer > div > button"
  //         );
  //       }
  //       loginRetries[selectedTraveler] += 1;
  //       await loginPassenger(selectedTraveler);
  //     }
  //   } catch { }
  // }
}

async function uploadDocuments(selectedTraveler, isUseOriginal = false) {
  const passenger = data.travellers[selectedTraveler];
  const isPassportNotUploaded = await page.$("#passportPhoto");
  if (isPassportNotUploaded) {
    // await page.waitForSelector("#passportPhoto", {
    //   timeout: 0,
    // });

    if (isUseOriginal) {
      const passportPath = path.join(
        util.passportsFolder,
        `${passenger.passportNumber}.jpg`
      );
      await util.downloadImage(passenger.images.passport, passportPath);

      await util.commitFile("#passportPhoto", passportPath);
      return;
    } else {
      const resizedPassportPath = await util.downloadAndResizeImage(
        passenger,
        400,
        800,
        "passport",
        400,
        1024,
        true
      );
      await util.commitFile("#passportPhoto", resizedPassportPath);
    }
  }

  // const passportPath = path.join(
  //   util.passportsFolder,
  //   `${passenger.passportNumber}.jpg`
  // );
  // await util.downloadImage(passenger.images.passport, passportPath);

  // await util.commitFile("#passportPhoto", passportPath);

  const isPhotoNotUploaded = await page.$("#personalPhoto");
  if (isPhotoNotUploaded) {
    // await page.waitForSelector("#personalPhoto", {
    //   timeout: 0,
    // });

    // TODO: image not being resized to 15kb...
    const resizedPhotoPath = await util.downloadAndResizeImage(
      passenger,
      200,
      200,
      "photo",
      5,
      17,
      true
    );
    await util.commitFile("#personalPhoto", resizedPhotoPath);
  }
  // const photoPath = path.join(
  //   util.photosFolder,
  //   `${passenger.passportNumber}_photo.jpg`
  // );

  // await util.downloadImage(passenger.images.photo, photoPath);

  // await util.commitFile("#personalPhoto", photoPath);

  const isResidencyNotUploaded = await page.$("#residencyPhoto");

  if (isResidencyNotUploaded) {
    // residence upload
    try {
      // await page.waitForSelector("#residencyPhoto", {
      //   timeout: 0,
      // });

      // let residencyPath = path.join(
      //   util.residencyFolder,
      //   `${passenger.passportNumber}_res.jpg`
      // );
      // await util.downloadImage(
      //   passenger.images.residency || passenger.images.passport,
      //   residencyPath
      // );

      const residencyPath = await util.downloadAndResizeImage(
        passenger,
        400,
        800,
        "residency",
        400,
        1024,
        true
      );
      await util.commitFile("#residencyPhoto", residencyPath);
    } catch {
      const residencyPath2 = await util.downloadAndResizeImage(
        passenger,
        400,
        800,
        "passport",
        400,
        1024,
        true
      );

      await util.commitFile("#residencyPhoto", residencyPath2);
    }
  }
  const rejectionReason = await handleDialogBox(passenger);
  if (rejectionReason && uploadDocumentRetries < 2) {
    // retry uploading documents once to open manual mode
    uploadDocumentRetries = uploadDocumentRetries + 1;
    await uploadDocuments(util.getSelectedTraveler());
    await handleDialogBox(passenger);
  }
}

async function pasteSimulatedPassport() {
  const passenger = data.travellers[util.getSelectedTraveler()];
  await util.downloadImage(
    passenger.images.passport,
    getPath(`${passenger.passportNumber}.jpg`)
  );
  const fontName = "OCRB";
  // Text to be added at the bottom
  const textLine1 = passenger.codeline.split("\n")[0];
  const textLine2 = passenger.codeline.split("\n")[1];
  const encodedTextLine1 = textLine1.replace(/</g, "&lt;");
  const encodedTextLine2 = textLine2.replace(/</g, "&lt;");

  const height = 100;
  const mrzImage = `
<svg width="600" height="${height}" xmlns="http://www.w3.org/2000/svg">
  <!-- Background rectangle -->
  <rect fill="white" x="0" y="0" width="600" height="${height}" />
  <text x="40" y="50" font-family="${fontName}" font-size="16" fill="black">
  ${encodedTextLine1}
  </text>
  <text x="40" y="75" font-family="${fontName}" font-size="16" fill="black">
  ${encodedTextLine2}
  </text>
</svg>
`;

  const passportPathMrz = path.join(
    util.passportsFolder,
    `${passenger.passportNumber}_mrz.png`
  );
  const mrzBuffer = Buffer.from(mrzImage);
  await sharp(getPath(`${passenger.passportNumber}.jpg`))
    .resize(600, 400)
    .grayscale()
    .composite([
      {
        input: mrzBuffer,
        top: 300,
        left: 0,
      },
    ])
    .png()
    .toFile(passportPathMrz);

  await util.commitFile("#passportPhoto", passportPathMrz);
}

async function uploadFakePassport() {
  await page.waitForSelector("#personalPhoto");
  const blankPhotoPath = path.join(__dirname, "dummy-nusuk-hajj-photo.jpg");
  await util.commitFile("#personalPhoto", blankPhotoPath);

  await new Promise((resolve) => setTimeout(resolve, 1000));

  await page.waitForSelector("#passportPhoto");
  const blankPassportPath = path.join(
    __dirname,
    "dummy-nusuk-hajj-passport.png"
  );
  await util.commitFile("#passportPhoto", blankPassportPath);
}

function formatTime(seconds) {
  const minutes = Math.floor(seconds / 60)
    .toString()
    .padStart(2, "0");
  const secs = (seconds % 60).toString().padStart(2, "0");
  return `00:${minutes}:${secs}`;
}

async function pasteOTPCode(err, code) {
  if (err === "no-code") {
    setTimeout(async () => {
      if (emailCodeCounter < 50) {
        emailCodeCounter++;
        try {
          await page.waitForSelector("#hajonsoft-commander-alert");
          if (err.startsWith("Error:")) {
            await page.$eval(
              "#hajonsoft-commander-alert",
              (el, message) => (el.innerText = message),
              err
            );
            return;
          }
          await page.$eval(
            "#hajonsoft-commander-alert",
            (el, i) =>
              (el.innerText = `Checking email ${i}/00:02:30 فحص البريد`),
            formatTime(emailCodeCounter * 3)
          );
        } catch { }
        getOTPCode();
      } else {
        const passenger = data.travellers[util.getSelectedTraveler()];
        await kea.updatePassenger(
          data.system.accountId,
          passenger.passportNumber,
          {
            mofaNumber: `NO-OTP-${moment().format("DD-MMM-YY")}`,
            "submissionData.nsh.status": "Rejected",
            "submissionData.nsh.rejectionReason": "No OTP code received",
          }
        );
        await page.browser().close();
        process.exit(0);
      }
    }, 3000);
    return;
  }
  if (err || !code) {
    try {
      await page.waitForSelector("#hajonsoft-commander-alert");
      if (err.startsWith("Error:")) {
        await page.$eval(
          "#hajonsoft-commander-alert",
          (el, message) => (el.innerText = message),
          err
        );
        return;
      }
      await page.$eval(
        "#hajonsoft-commander-alert",
        (el, i) =>
          (el.innerText = `Checking email ${i++}/50  فحص البريد الإلكتروني`),
        emailCodeCounter
      );
    } catch { }

    return;
  }
  if (codeUsed(code)) {
    return;
  }
  await util.commit(
    page,
    [
      {
        selector: "#otp-inputs > input:nth-child(2)",
        value: () => code,
      },
    ],
    {}
  );
}

async function pasteOTPCodeCompanion(err, code) {
  if (err === "no-code") {
    setTimeout(async () => {
      if (emailCodeCounter < 50) {
        emailCodeCounter++;
        try {
          await page.waitForSelector("#hajonsoft-commander-alert");
          if (err.startsWith("Error:")) {
            await page.$eval(
              "#hajonsoft-commander-alert",
              (el, message) => (el.innerText = message),
              err
            );
            return;
          }
          await page.$eval(
            "#hajonsoft-commander-alert",
            (el, i) =>
              (el.innerText = `Checking email ${i}/50  فحص البريد الإلكتروني`),
            emailCodeCounter
          );
        } catch { }
        getCompanionOTPCode();
      }
    }, 3000);
    return;
  }
  if (err || !code) {
    try {
      await page.waitForSelector("#hajonsoft-commander-alert");
      if (err.startsWith("Error:")) {
        await page.$eval(
          "#hajonsoft-commander-alert",
          (el, message) => (el.innerText = message),
          err
        );
        return;
      }
      await page.$eval(
        "#hajonsoft-commander-alert",
        (el, i) =>
          (el.innerText = `Checking email ${i++}/50  فحص البريد الإلكتروني`),
        emailCodeCounter
      );
    } catch { }

    return;
  }
  if (codeUsed(code)) {
    return;
  }
  await util.commit(
    page,
    [
      {
        selector: "#otp-inputs > input:nth-child(1)",
        value: () => code,
      },
    ],
    {}
  );

  await util.clickWhenReady("#OTPModalBtn", page);
}

function getPassword(passenger) {
  if (passenger.email && passenger.email.includes("/")) {
    return passenger.email.split("/")[1];
  }
  return data.system.password;
}

async function closeAccountCreatedSuccessModal() {
  try {
    const isAccountCreatedModal = await page.$(
      "body > div.swal-overlay.swal-overlay--show-modal > div > div.swal-title"
    );
    if (isAccountCreatedModal) {
      await page.click(
        "body > div.swal-overlay.swal-overlay--show-modal > div > div.swal-footer > div > button"
      );
      return new Promise((resolve) => setTimeout(resolve, 500));
    }
  } catch (e) {
    console.log(e);
  }
}

async function summaryResidence(selectedTraveler) {
  const passenger = data.travellers[selectedTraveler];
  try {
    await checkIfNotChecked("#HaveValidResidencyYes");
    await util.commit(
      page,
      [
        {
          selector: "#BackgroundStepOneViewModel_ResidencyIdNumber",
          value: (row) => passenger.idNumber,
        },
      ],
      passenger
    );

    await page.$eval(
      "body > main > div.system > div > div.system-content.p-3 > form > div.row.mb-4 > div:nth-child(2) > div > label",
      (el, idNumber) => (el.innerText = "Residency ID Number: => " + idNumber),
      passenger.idNumber
    );

    if (passenger.idIssueDt) {
      await page.$eval(
        "body > main > div.system > div > div.system-content.p-3 > form > div.row.mb-4 > div:nth-child(3) > div > label",
        (el, issueDate) =>
          (el.innerText = "Residence ID Issue Date: => " + issueDate),
        passenger.idIssueDt.dmmmy
      );
    }

    if (passenger.idExpireDt) {
      uncheckIfChecked("#expiryDateNotSpecified");
      await page.$eval(
        "body > main > div.system > div > div.system-content.p-3 > form > div.row.mb-4 > div:nth-child(4) > div.mb-3.datepicker-input > label",
        (el, expireDate) =>
          (el.innerText = "Residence ID Expiry Date: => " + expireDate),
        passenger.idExpireDt.dmmmy
      );
    } else {
      checkIfNotChecked("#expiryDateNotSpecified");
    }
  } catch (e) { }
}

async function completeRegistration(selectedTraveler) {
  const passenger = data.travellers[selectedTraveler];

  await checkIfNotChecked("#PassportSummaryViewModel_ConsentToAllAboveData");
  await checkIfNotChecked("#PassportSummaryViewModel_ConfirmAccuracyOfData");
  const nationality = nationalities.find(
    (n) =>
      n.name.toLowerCase().trim() ===
      passenger.nationality.name.toLowerCase().trim()
  )?.uuid;
  await util.commit(
    page,
    [
      {
        selector: "#PassportSummaryViewModel_FirstNameAr",
        value: (row) => row.nameArabic.first,
      },
      {
        selector: "#PassportSummaryViewModel_SecondNameAr",
        value: (row) => row.nameArabic.father,
      },
      {
        selector: "#PassportSummaryViewModel_MiddleNameAr",
        value: (row) => row.nameArabic.grand,
      },
      {
        selector: "#PassportSummaryViewModel_LastNameAr",
        value: (row) => row.nameArabic.last,
      },
      {
        selector: "#PassportSummaryViewModel_FirstNameEn",
        value: (row) => row.name.first,
      },
      {
        selector: "#PassportSummaryViewModel_SecondNameEn",
        value: (row) => row.name.father,
      },
      {
        selector: "#PassportSummaryViewModel_MiddleNameEn",
        value: (row) => row.name.grand,
      },
      {
        selector: "#PassportSummaryViewModel_LastNameEn",
        value: (row) => row.name.last,
      },
      {
        selector: "#PassportSummaryViewModel_BirthPlace",
        value: (row) => row.birthPlace || row.nationality.name,
      },
      {
        selector: "#PassportSummaryViewModel_IssueDate",
        value: (row) => row.issueDate,
      },
      {
        selector: "#PassportSummaryViewModel_IssuePlace",
        value: (row) => row.issuePlace,
      },
      {
        selector: "#PassportSummaryViewModel_PassportNumber",
        value: (row) => row.passportNumber,
      },
      {
        selector: "#PassportSummaryViewModel_GenderId",
        value: (row) =>
          row.gender === "Male"
            ? "24d70000-4100-0250-c0aa-08da85bad857"
            : "24d70000-4100-0250-08e6-08da85bae1e6",
      },
      {
        selector: "#PassportSummaryViewModel_PassportTypeId",
        value: (row) => "074240a9-e07f-4959-889d-b163c8743dad",
      },
      {
        selector: "#PassportSummaryViewModel_IssuePlace",
        value: (row) => row.placeOfIssue,
      },
      {
        selector: "#PassportSummaryViewModel_NationalityId",
        value: (row) => nationality,
      },
      {
        selector: "#PassportSummaryViewModel_CityName",
        value: () =>
          data.system.country.name,
      },
    ],
    passenger
  );

  await labeler(
    page,
    passenger.dob.dmmmy,
    "#summary-from > div:nth-child(1) > div:nth-child(2) > div.row > div > div > div:nth-child(11) > div > label"
  );
  await labeler(
    page,
    passenger.gender,
    "#summary-from > div:nth-child(1) > div:nth-child(2) > div.row > div > div > div:nth-child(13) > div > label"
  );
  await labeler(
    page,
    passenger.passportNumber,
    "#summary-from > div:nth-child(1) > div:nth-child(2) > div.row > div > div > div:nth-child(15) > div > label"
  );

  await labeler(
    page,
    passenger.passIssueDt.dmmmy,
    "#summary-from > div:nth-child(1) > div:nth-child(2) > div.row > div > div > div:nth-child(17) > div > label"
  );
  await labeler(
    page,
    passenger.passExpireDt.dmmmy,
    "#summary-from > div:nth-child(1) > div:nth-child(2) > div.row > div > div > div:nth-child(18) > div > label"
  );
  await labeler(
    page,
    passenger.placeOfIssue,
    "#summary-from > div:nth-child(1) > div:nth-child(2) > div.row > div > div > div:nth-child(16) > div > label"
  );

  await enterDate("#PassportSummaryViewModel_BirthDate", passenger.dob.dmmmy);
  await enterDate(
    "#PassportSummaryViewModel_IssueDate",
    passenger.passIssueDt.dmmmy
  );
  await enterDate(
    "#PassportSummaryViewModel_ExpiryDate",
    passenger.passExpireDt.dmmmy
  );

  kea.updatePassenger(data.system.accountId, passenger.passportNumber, {
    "submissionData.nsh.status": "Submitted",
  });

  if (global.headless || global.visualHeadless) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    await page.click("#submitBtn");
    try {
      await page.waitForSelector(
        "body > div.swal-overlay.swal-overlay--show-modal > div > div.swal-footer > div:nth-child(2) > button"
      );
      await page.click(
        "body > div.swal-overlay.swal-overlay--show-modal > div > div.swal-footer > div:nth-child(2) > button"
      );
      await handleDialogBox(passenger);
    } catch { }
  }
}

async function enterDate(selector, value) {
  const elementValue = await page.$eval(selector, (el) => el.value);

  if (!elementValue) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await page.evaluate(
      (params) => {
        const ele = document.querySelector(params[0]);
        ele.value = params[1];
      },
      [selector, value]
    );
  }
}

function canGetCode(email, domain) {
  // if (email.includes(domain)) {
  //   return true;
  // }
  return true;
}

async function runParallel() {
  let startIndex = 0;
  let selectedParallelTraveller = 1;
  let monitorWidth = 1920;
  let monitorHeight = 1080;
  if (!nusukParallel) {
    selectedParallelTraveller = await page.$eval("#hajonsoft_select", (el) =>
      Number(el.value)
    );
    startIndex = Math.max(0, selectedParallelTraveller - 1); // Convert 1-based to 0-based
    monitorWidth = await page.evaluate(() => screen.width);
    monitorHeight = await page.evaluate(() => screen.height);
  }
  const leads = data.travellers.slice(startIndex, startIndex + MAX_PARALLEL);

  const commands = [];
  for (let index = 0; index < Math.min(leads.length, MAX_PARALLEL); index++) {
    const passenger = leads[index];
    const newArgs = process.argv.map((v) => {
      if (v.includes("/node") || v.includes("\\node")) {
        return `"${v}"`;
      }
      if (v.includes("hajonsoft-eagle")) {
        return `"${v}"`;
      }
      if (v.startsWith("--submissionId")) {
        return `${v} --passengerIds=${passenger.id
          } --auto -windowed --index=${index}/${Math.min(
            leads.length,
            MAX_PARALLEL
          )} --monitor-width=${monitorWidth} --monitor-height=${monitorHeight} --visualHeadless`;
      }
      if (v.startsWith("--passengerId")) {
        return ` --visualHeadless `;
      }
      if (v.startsWith("--parallel")) {
        return ` `;
      }
      if (v.startsWith("--nusuk")) {
        return ` `;
      }
      return v;
    });
    const command = newArgs.join(" "); //Make one line
    console.log(command);
    commands.push(command);
    childProcess.exec(command, function (error, stdout, stderr) {
      if (error) {
        console.log("Parallel Run Error: " + error.code);
      }
      if (stdout) {
        console.log("Parallel Run: " + stdout);
      }
      if (stderr) {
        console.log("Parallel Run: " + stderr);
      }
    });
  }
  // let newCommand = commands.join(" & ");
  // if (process.argv.includes("--musharaf")) {
  //   newCommand = `start "" ${newCommand.replaceAll('&', '& start "" ')}`;
  // }
  // console.log(newCommand);
  // run the command using child process
  // childProcess.exec(newCommand, function (error, stdout, stderr) {
  //   if (error) {
  //     console.log("Parallel Run Error: " + error.code);
  //   }
  //   if (stdout) {
  //     console.log("Parallel Run: " + stdout);
  //   }
  //   if (stderr) {
  //     console.log("Parallel Run: " + stderr);
  //   }
  // });
  if (!nusukParallel) {
    await page.browser().close();
  }
}

module.exports = { send };

// TODO: Refactor opprtunities
//  2- modularize the code on seaparate files
//  4- implement new captcha mouse click
