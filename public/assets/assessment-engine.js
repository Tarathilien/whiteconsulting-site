/* Unified assessment: question list and branching for the site. GENERATED from the Apps Script Content.gs and Engine.gs.
   Do not edit by hand: regenerate with gen/browser_engine.js so the site and the backend stay in step. */
(function (root) {
"use strict";
var CONTENT = {"generatedOn":"2026-11-27","intake":[{"question":"What best describes your organization?","multi":false,"choices":["Nonprofit","Business","School or education provider"]},{"question":"How many people work or regularly volunteer for you?","multi":false,"choices":["1 to 5","6 to 15","16 to 30","31 to 50","More than 50"]},{"question":"Which of these does your organization handle? Select all that apply.","multi":true,"choices":["Health information","Children's or youth records","Card payments or donations","Confidential client, member or tax records","None of these"]},{"question":"Who looks after your computers, accounts and email today?","multi":false,"choices":["Nobody in particular","A staff member","A volunteer","An outside IT provider"]},{"question":"What is your main priority right now?","multi":false,"choices":["Funding or audits","Legal exposure","Protecting customer or member data","Saving time with AI","Not sure"]}],"questions":[{"id":"IT1","title":"Domain control","module":"it","retired":false,"severity":5,"question":"Does your organization own the account that controls your website domain name, with a login you can reach?","scored":true},{"id":"IT2","title":"Second administrator","module":"it","retired":false,"severity":5,"question":"Can at least two people administer your main accounts (email, file storage, website)?","scored":true},{"id":"IT3","title":"Multi-factor sign-in","module":"it","retired":false,"severity":5,"question":"Is multi-factor sign-in (a code or approval on a phone) required for everyone's email?","scored":true},{"id":"IT4","title":"Backups","module":"it","retired":false,"severity":5,"question":"Are your important files backed up automatically to a location separate from your main systems?","scored":true},{"id":"IT5","title":"Leaving checklist","module":"it","retired":false,"severity":4,"question":"When staff or volunteers leave, do you have a checklist for removing their access to every system?","scored":true},{"id":"IT6","title":"Incident plan","module":"it","retired":false,"severity":4,"question":"If an account were taken over tomorrow, would your team know who to call and what to do first?","scored":true},{"id":"IT7","title":"Updates","module":"it","retired":false,"severity":3,"question":"Are computers and phones set to install security updates automatically?","scored":true},{"id":"IT8","title":"Scam email training","module":"it","retired":false,"severity":3,"question":"Have staff been shown how to spot scam emails in the past year?","scored":true},{"id":"A1","title":"Gate: staff use of AI","module":"ai","retired":false,"severity":null,"question":"Do staff use AI tools for work, including AI built into software you already use?","gate":true,"scored":false},{"id":"A1b","title":"AI tools in use","module":"ai","retired":false,"severity":null,"question":"Which AI tools do staff use? Select all that apply.","choices":["ChatGPT","Microsoft Copilot","Google Gemini","Claude","AI features built into other software","Other","Not sure"],"multi":true,"scored":false},{"id":"A2","title":"Approved tools","module":"ai","retired":false,"severity":3,"question":"Is there a written list of AI tools staff are allowed to use?","scored":true},{"id":"A3","title":"Never-enter rule","module":"ai","retired":false,"severity":5,"question":"Do staff know in writing which information must never be entered into AI tools, such as identifying details, health information, donor or payment details, customer data and passwords?","scored":true},{"id":"A4","title":"Work accounts","module":"ai","retired":false,"severity":5,"question":"Do staff use paid organization accounts with data protections turned on, instead of free personal AI accounts?","scored":true},{"id":"A5","title":"Vendor terms","module":"ai","retired":false,"severity":4,"question":"Has someone read each AI tool's privacy terms, including whether your inputs are used to train the tool and how long they are kept?","scored":true},{"id":"A6","title":"Human review","module":"ai","retired":false,"severity":3,"question":"Does a person check AI output before it is sent or used?","scored":true},{"id":"A7","title":"Written AI policy","module":"ai","retired":false,"severity":4,"question":"Is there a written AI policy that staff have read?","scored":true},{"id":"A8","title":"Leadership visibility","module":"ai","retired":true,"severity":null,"question":"Do your leaders or board see how AI is being used?","scored":false},{"id":"CN1","title":"Funder requirements","module":"nonprofit","retired":false,"severity":4,"question":"Do you keep written records showing how you meet your funders' technology and data requirements, such as grant conditions?","scored":true},{"id":"CN2","title":"Access review","module":"nonprofit","retired":false,"severity":4,"question":"Do you review at least once a year who has access to your financial and donor systems?","scored":true},{"id":"CN3","title":"Written technology policies","module":"nonprofit","retired":false,"severity":3,"question":"Do you have written technology policies, covering acceptable use, data handling and access, that staff have signed?","scored":true},{"id":"CB1","title":"Customer data inventory","module":"business","retired":false,"severity":5,"question":"Do you know what customer information you hold and where each type is stored?","scored":true},{"id":"CB2","title":"Exposure plan","module":"business","retired":false,"severity":5,"question":"Do you have a written plan for what to do, and who to notify, if customer data is exposed?","scored":true},{"id":"CB3","title":"Vendor protections","module":"business","retired":false,"severity":3,"question":"Do your contracts with software vendors and service providers say how they protect your customers' data?","scored":true},{"id":"DH","title":"Health information","module":"addon","retired":false,"severity":5,"question":"Are staff told in writing not to put health information into email, chat tools or AI tools that are not approved to hold it?","scored":true},{"id":"DC","title":"Children's or youth records","module":"addon","retired":false,"severity":5,"question":"Are children's or youth records kept in one system with limited access, and are staff told never to put them into AI tools?","scored":true},{"id":"DP","title":"Card payments or donations","module":"addon","retired":false,"severity":5,"question":"Are card payments and donations handled only by a payment provider, so your staff never see or store card numbers?","scored":true},{"id":"DR","title":"Confidential client, member or tax records","module":"addon","retired":false,"severity":5,"question":"Are confidential client, member or tax records kept in one system with limited access, and out of personal accounts and unapproved tools?","scored":true}]};
var poolIndex_ = null;
var INTAKE_KEYS = {"org":["nonprofit","business","school"],"size":["1-5","6-15","16-30","31-50","50+"],"data":["health","children","cards","confidential","none"],"it":["nobody","staff","volunteer","outside"],"priority":["funding","legal","data","ai_time","not_sure"]};
var INTAKE_ORDER = ["org","size","data","it","priority"];
var ADDON_FOR_DATA = {"health":"DH","children":"DC","cards":"DP","confidential":"DR"};
var DEFAULT_ENGINE_CFG = {"itCap":8,"aiCap":8,"complianceCap":3,"addonCap":4,"maxQuestions":28,"intakeCount":5,"thresholdBuilding":40,"thresholdEstablished":65,"thresholdStrong":85,"strongBlockedBySeverity5":true,"gettingStartedCapCount":3};
function pool_() {
  if (poolIndex_) return poolIndex_;
  poolIndex_ = {};
  CONTENT.questions.forEach(function (q, i) { poolIndex_[q.id] = { q: q, order: i }; });
  return poolIndex_;
}

function q_(id) {
  var e = pool_()[id];
  if (!e) throw new Error('Unknown question: ' + id);
  return e.q;
}

function ranked_(module) {
  return CONTENT.questions
    .filter(function (q) { return q.module === module && !q.retired && q.severity !== null && q.severity !== undefined && q.id !== 'A1' && q.id !== 'A1b'; })
    .map(function (q) { return { id: q.id, severity: q.severity, order: pool_()[q.id].order }; })
    .sort(function (a, b) { return b.severity - a.severity || a.order - b.order; })
    .map(function (x) { return x.id; });
}

function intakeProblems_(intake) {
  var p = [];
  INTAKE_ORDER.forEach(function (k) {
    var v = intake ? intake[k] : undefined;
    var keys = INTAKE_KEYS[k];
    if (k === 'data') {
      if (!Array.isArray(v) || v.length === 0) { p.push('data: choose at least one'); return; }
      v.forEach(function (x) { if (keys.indexOf(x) < 0) p.push('data: unknown ' + x); });
      if (v.indexOf('none') >= 0 && v.length > 1) p.push('data: "none" cannot be combined');
    } else if (keys.indexOf(v) < 0) {
      p.push(k + ': unknown or missing');
    }
  });
  return p;
}

function validAnswer_(id, a) {
  if (id === 'A1') return a === 'Y' || a === 'N' || a === 'S';
  if (id === 'A1b') return Array.isArray(a) && a.length > 0;
  return a === 'Y' || a === 'P' || a === 'N' || a === 'S';
}

function planQuestions(intake, answers, cfg) {
  cfg = cfg || DEFAULT_ENGINE_CFG;
  answers = answers || {};
  var problems = intakeProblems_(intake);
  if (problems.length) throw new Error('Intake incomplete: ' + problems.join('; '));

  var it = ranked_('it');
  var seq = it.slice(0, cfg.itCap);
  seq.push('A1');
  var gate = answers.A1;
  var gateKnown = validAnswer_('A1', gate);
  var alsoHandles = [];

  if (gateKnown) {
    if (gate === 'N') {
      seq = seq.concat(it.slice(cfg.itCap));
    } else {
      seq.push('A1b');
      seq = seq.concat(ranked_('ai').slice(0, cfg.aiCap - 2));
    }
    var orgModule = intake.org === 'business' ? 'business' : 'nonprofit';
    seq = seq.concat(ranked_(orgModule).slice(0, cfg.complianceCap));

    var selected = intake.data.filter(function (d) { return d !== 'none'; }).map(function (d) { return ADDON_FOR_DATA[d]; });
    selected.sort(function (a, b) {
      return (q_(b).severity - q_(a).severity) || (pool_()[a].order - pool_()[b].order);
    });
    seq = seq.concat(selected.slice(0, cfg.addonCap));
    alsoHandles = selected.slice(cfg.addonCap);
  }

  var next = null;
  for (var i = 0; i < seq.length; i++) {
    if (!validAnswer_(seq[i], answers[seq[i]])) { next = seq[i]; break; }
  }
  var total = cfg.intakeCount + seq.length;
  if (total > cfg.maxQuestions) throw new Error('Plan exceeds ' + cfg.maxQuestions + ' questions: ' + total);
  return { sequence: seq, next: next, complete: gateKnown && next === null, total: total, alsoHandles: alsoHandles };
}
root.JWCA = { CONTENT: CONTENT, INTAKE_KEYS: INTAKE_KEYS, INTAKE_ORDER: INTAKE_ORDER, DEFAULT_ENGINE_CFG: DEFAULT_ENGINE_CFG, planQuestions: planQuestions, q: q_, validAnswer: validAnswer_ };
})(typeof window !== "undefined" ? window : this);
