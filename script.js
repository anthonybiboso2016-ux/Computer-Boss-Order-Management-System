'use strict';

const $ = (id) => document.getElementById(id);

// Keep a temporarily unavailable view element from crashing the Android WebView.
function setHTML(id, html) {
  const element = $(id);
  if (element) element.innerHTML = html;
}

// Hardcoded Supabase Credentials
const SUPABASE_URL = 'https://doqerudtbguyozcncgrr.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_Y8YOe4LGU4bJ30HMdHQIFw_6dhfX191';
const APP_DATA_CACHE_KEY = 'computerBossAppData-v1';

const state = {
  orders: [],
  payments: [],
  selectedPaymentCustomer: null,
  selectedPaymentOrderId: null,
  customerDateSortDirection: 'desc',
  dailyReminderScheduleKey: '',
  psgc: { provinces: [] },
  supabase: null,
  refreshPromise: null,
  refreshQueued: false,
  appReady: false,
  lastLifecycleRefreshAt: 0,
  adminPeriod: 'all',
  adminOrderType: 'all',
  adminDateSortDirection: 'desc',
  orderRealtimeChannel: null,
  ownOrderSignatures: [],
  ownOrderIds: new Set(),
  notifiedOrderIds: new Set(),
  notificationPollingReady: false,
  notificationPollTimer: null,
  webPushSubscriptionActive: false,
  notificationAudioContext: null,
  orderNotificationAudio: null,
  notificationSoundUnlocked: false,
  orderNotificationQueue: Promise.resolve()
};

const ITEM_OPTIONS = [
  'Set A', 'Set B', 'Set C', 'Set D', 'Set E', 'Set F', 'Set M', 'Set P', 'Set S', 'Set V', 'Set 14',
  'Gaming PC Set 1', 'Gaming PC Set 3', 'Gaming PC Set 4', 'Gaming PC Set 5',
  'Gaming PC Set 8', 'Gaming PC Set 9', 'Gaming PC Set 10', 'Gaming PC Set 11',
  'Gaming PC Set 12', 'Gaming PC Set 16', 'Custom Build',
  'Twin Pisonet A', 'Twin Pisonet B', 'Twin Pisonet C', 'Twin Pisonet D', 'Twin Pisonet E', 'Twin Pisonet F',
  'Laptop Acer', 'Laptop Asus', 'Laptop MSI', 'Laptop AOC', 'Laptop Lenovo', 'Laptop Ningmei',
];
const ITEM_OTHER_VALUE = '__other__';

const PAYMENT_METHODS = [
  'Cash', 'GCash', 'BPI', 'BDO', 'Credit Card', 'QRPH', 'Homecredit',
  'Skyro', 'Salmon', 'BDO CC Installment', 'JNT COD', 'RP', 'Cheque',
];
const STRAIGHT_PAYMENT_METHODS = [
  'Cash', 'Gcash **472', 'Gcash **776', 'BDO **2335', 'BPI **691', 'MariBank **1296',
  'Credit Card (BDO **2335)', 'QRPH (BDO **2335)', 'Cheque (Denven Enterprise)',
];
const INSTANT_STRAIGHT_PAYMENT_METHODS = [
  'Cash', 'Gcash **472', 'Gcash **776', 'BDO **2335', 'BPI **691', 'MariBank **1296',
];
const FINANCING_PAYMENT_METHODS = ['Homecredit', 'Skyro', 'Salmon', 'BDO CC Installment', 'JNT Settlement', 'RP'];

const DELIVERY_RIDERS = ['Albert', 'Kokong', 'Angkul Junjun', 'Angkul Dennis', 'Idol', 'Others'];
const SHIPPING_COURIERS = ['JNT', 'LBC', 'Shopee', 'Others'];
const STANDARD_SELLERS = ['Arian', 'Vicky', 'Ralph', 'Dennis'];

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

function money(value) {
  const amount = Number(value || 0);
  return '₱' + amount.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function todayISO() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function formatDateDisplay(dateString) {
  if (!dateString) return '';
  const value = String(dateString).slice(0, 10);
  const parts = value.split('-');
  if (parts.length !== 3 || parts[0].length !== 4) return String(dateString);
  return parts[1] + '/' + parts[2] + '/' + parts[0];
}

function isFinancingPaymentMethod(method) {
  return FINANCING_PAYMENT_METHODS.indexOf(method) !== -1 || method === 'BDO Installment' || method === 'JNT COD';
}

function isRPPaymentMethod(method) {
  return String(method || '') === 'RP';
}

function isCollectedPaymentStatus(status, method) {
  if (isRPPaymentMethod(method)) return false;
  return status === 'Confirmed' || status === 'Credited';
}

function isInstantStraightPaymentMethod(method) {
  return INSTANT_STRAIGHT_PAYMENT_METHODS.indexOf(method) !== -1;
}

function supportsCreditedAction(payment) {
  if (isRPPaymentMethod(payment.method)) return false;
  if (isFinancingPaymentMethod(payment.method)) return true;
  if (isInstantStraightPaymentMethod(payment.method)) return true;
  const method = getPaymentRuleMethod(payment.method);
  return method === 'Credit Card' || method === 'QRPH' || method === 'Cheque';
}

function paymentStatusClass(status) {
  if (status === 'Credited') return 'credited';
  if (status === 'Confirmed') return 'confirmed';
  return '';
}

function getFinancingMethodKey(method) {
  if (method === 'BDO Installment' || method === 'BDO CC Installment') return 'BDO CC Installment';
  if (method === 'JNT COD') return 'JNT Settlement';
  return method;
}

function getPaymentRuleMethod(method) {
  const value = String(method || '');
  if (value.indexOf('Credit Card') === 0) return 'Credit Card';
  if (value.indexOf('QRPH') === 0) return 'QRPH';
  if (value.indexOf('Cheque') === 0) return 'Cheque';
  return value;
}

function getNetPaymentAmount(payment) {
  const amount = Number(payment.amount || 0);
  switch (getPaymentRuleMethod(getFinancingMethodKey(payment.method))) {
    case 'BDO CC Installment': return amount * 0.95;
    case 'JNT Settlement': return amount * 0.98;
    case 'Credit Card': return amount * 0.955;
    case 'QRPH': return amount * 0.96;
    case 'Cheque': return amount * 0.99;
    default: return amount;
  }
}

function addDaysToISODate(dateString, days, businessDays) {
  if (!dateString) return '';
  const date = new Date(dateString + 'T00:00:00');
  if (Number.isNaN(date.getTime())) return '';
  let remaining = days;
  while (remaining > 0) {
    date.setDate(date.getDate() + 1);
    if (!businessDays || (date.getDay() !== 0 && date.getDay() !== 6)) remaining -= 1;
  }
  return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
}

function getExpectedCreditDate(payment) {
  const method = getPaymentRuleMethod(getFinancingMethodKey(payment.method));
  if (method === 'Skyro') return addDaysToISODate(payment.dateSettled, 0, false);
  if (method === 'Salmon') return addDaysToISODate(payment.dateSettled, 1, true);
  if (method === 'BDO CC Installment') return addDaysToISODate(payment.dateSettled, 4, true);
  if (method === 'Homecredit' || method === 'JNT Settlement') return addDaysToISODate(payment.dateSettled, 1, false);
  if (method === 'Credit Card' || method === 'QRPH') return addDaysToISODate(payment.dateSettled, 4, true);
  if (method === 'Cheque') return addDaysToISODate(payment.dateSettled, 3, true);
  if (STRAIGHT_PAYMENT_METHODS.indexOf(method) !== -1) return addDaysToISODate(payment.dateSettled, 0, false);
  return '';
}

function getAndroidLocalNotifications() {
  const capacitor = window.Capacitor;
  if (!capacitor || capacitor.getPlatform() !== 'android' || typeof capacitor.registerPlugin !== 'function') return null;
  if (!getAndroidLocalNotifications.plugin) {
    getAndroidLocalNotifications.plugin = capacitor.registerPlugin('LocalNotifications');
  }
  return getAndroidLocalNotifications.plugin;
}

async function ensureAndroidNotificationChannels(plugin) {
  const channelSettings = {
    importance: 4,
    visibility: 1,
    vibration: true,
    lights: true,
    lightColor: '#348B56'
  };
  await Promise.all([
    plugin.createChannel({
      ...channelSettings,
      id: 'daily-order-reminders',
      name: 'Daily order reminders',
      description: 'Daily reminders to review active orders.'
    }),
    plugin.createChannel({
      ...channelSettings,
      id: 'new-order-alerts',
      name: 'New order alerts',
      description: 'Immediate alerts when new orders arrive.'
    })
  ]);
}

async function requestAndroidNotificationPermission(plugin) {
  let permission = await plugin.checkPermissions();
  if (permission.display !== 'granted') permission = await plugin.requestPermissions();
  return permission.display === 'granted';
}

async function hasAndroidNotificationPermission(plugin) {
  const permission = await plugin.checkPermissions();
  return permission.display === 'granted';
}

function getManilaDateTimeParts(date) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date).reduce(function (parts, item) {
    if (item.type !== 'literal') parts[item.type] = item.value;
    return parts;
  }, {});
}

async function updateDailyActiveOrderReminder() {
  const plugin = getAndroidLocalNotifications();
  if (!plugin || !state.supabase) return;

  try {
    if (!await hasAndroidNotificationPermission(plugin)) return;
    await ensureAndroidNotificationChannels(plugin);

    const activeCount = state.orders.filter(
      (order) => ['Draft', 'Cancelled', 'Completed'].indexOf(order.status) === -1
    ).length;
    const now = new Date();
    const manilaParts = getManilaDateTimeParts(now);
    const scheduleKey = [manilaParts.year, manilaParts.month, manilaParts.day, activeCount].join('-');
    if (state.dailyReminderScheduleKey === scheduleKey) return;

    const reminderIds = [9001, 9002, 9003];
    const pending = await plugin.getPending();
    const pendingIds = (pending.notifications || []).filter(function (notification) {
      return reminderIds.indexOf(notification.id) !== -1;
    }).map(function (notification) { return notification.id; });
    if (pendingIds.length) {
      await plugin.cancel({ notifications: pendingIds.map(function (id) { return { id: id }; }) });
    }

    const reminders = [
      { id: 9001, hour: 9, minute: 0 },
      { id: 9002, hour: 11, minute: 30 },
      { id: 9003, hour: 16, minute: 0 }
    ];
    await plugin.schedule({ notifications: reminders.map(function (reminder) {
      const targetUtc = Date.UTC(
        Number(manilaParts.year),
        Number(manilaParts.month) - 1,
        Number(manilaParts.day),
        reminder.hour - 8,
        reminder.minute
      );
      const at = new Date(targetUtc <= now.getTime() ? targetUtc + 86400000 : targetUtc);
      return {
        id: reminder.id,
        title: 'Daily order reminder',
        body: 'Hello Boss! May ' + activeCount + ' active orders tayo ngayon.',
        channelId: 'daily-order-reminders',
        smallIcon: 'ic_stat_notification',
        schedule: { at: at, repeats: true, allowWhileIdle: true },
        isExactNotification: false
      };
    }) });
    state.dailyReminderScheduleKey = scheduleKey;
  } catch (error) {
    console.warn('Could not schedule the daily order reminder:', error);
  }
}

async function notifyNewOrder(order) {
  const plugin = getAndroidLocalNotifications();
  if (!plugin || !document.hidden) return;

  try {
    if (!await hasAndroidNotificationPermission(plugin)) return;
    await ensureAndroidNotificationChannels(plugin);
    const items = getOrderItems(order);
    const itemNames = items.map((item) => item.name || 'Item').join(', ');
    const quantity = items.reduce((sum, item) => sum + Number(item.qty || 0), 0);
    const body = 'Hello Boss! May bagong order: ' + itemNames + ' (' + quantity + ' item/s).';
    await plugin.schedule({ notifications: [{
      id: Date.now() % 2147483647,
      title: 'New order',
      body: body,
      channelId: 'new-order-alerts',
      smallIcon: 'ic_stat_notification',
      schedule: { at: new Date(Date.now() + 1000), allowWhileIdle: true },
      isExactNotification: false
    }] });
  } catch (error) {
    console.warn('Could not show the new order notification:', error);
  }
}

function getOrderNotificationSignature(order) {
  const items = getOrderItems(order).map(function (item) {
    return String(item.name || '') + ':' + String(item.qty || 0);
  }).join('|');
  return [
    String(order.name || ''),
    String(order.contact1 || ''),
    String(order.date || ''),
    items
  ].join('||');
}

function unlockNotificationSound() {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    if (!state.notificationAudioContext) state.notificationAudioContext = new AudioContextClass();
    if (state.notificationAudioContext.state === 'suspended') state.notificationAudioContext.resume();
    state.notificationSoundUnlocked = true;
  } catch (error) {
    console.warn('Could not unlock notification sound:', error);
  }
}

function playNotificationSound() {
  try {
    unlockNotificationSound();
    const context = state.notificationAudioContext;
    if (!context || context.state !== 'running') return;

    const now = context.currentTime;
    [0, 0.16].forEach(function (offset) {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(offset === 0 ? 880 : 660, now + offset);
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.18, now + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.12);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(now + offset);
      oscillator.stop(now + offset + 0.13);
    });
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleServiceWorkerMessage);
    }
  } catch (error) {
    console.warn('Could not play notification sound:', error);
  }
}

function playNewOrderSound() {
  return new Promise(function (resolve) {
    let audio;
    let timeout;
    let finished = false;
    function finish() {
      if (finished) return;
      finished = true;
      window.clearTimeout(timeout);
      if (audio) {
        audio.removeEventListener('ended', finish);
        audio.removeEventListener('error', finish);
        audio.removeEventListener('loadedmetadata', scheduleFinishTimeout);
      }
      resolve();
    }
    function scheduleFinishTimeout() {
      window.clearTimeout(timeout);
      const duration = audio && Number.isFinite(audio.duration) ? audio.duration : 0;
      timeout = window.setTimeout(finish, duration > 0 ? duration * 1000 + 3000 : 120000);
    }

    try {
      if (!state.orderNotificationAudio) {
        state.orderNotificationAudio = new Audio('./Boss%20Order.mp3');
        state.orderNotificationAudio.preload = 'auto';
      }
      audio = state.orderNotificationAudio;
      scheduleFinishTimeout();
      audio.addEventListener('ended', finish);
      audio.addEventListener('error', finish);
      audio.addEventListener('loadedmetadata', scheduleFinishTimeout);
      audio.currentTime = 0;
      const playback = audio.play();
      if (playback && typeof playback.catch === 'function') {
        playback.catch(function (error) {
          console.warn('Could not play new order sound:', error);
          finish();
        });
      }
    } catch (error) {
      console.warn('Could not play new order sound:', error);
      finish();
    }
  });
}

function playClickSound() {
  try {
    unlockNotificationSound();
    const context = state.notificationAudioContext;
    if (!context || context.state !== 'running') return;

    const now = context.currentTime;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'triangle';
    oscillator.frequency.setValueAtTime(720, now);
    oscillator.frequency.exponentialRampToValueAtTime(520, now + 0.06);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.042, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.07);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(now);
    oscillator.stop(now + 0.075);
  } catch (error) {
    console.warn('Could not play click sound:', error);
  }
}

function speakOrderGreeting(message) {
  if (!('speechSynthesis' in window) || typeof window.SpeechSynthesisUtterance !== 'function') return;
  try {
    const tagalogVoice = window.speechSynthesis.getVoices().find(function (voice) {
      return /^(fil|tl)(-|$)/i.test(voice.lang || '');
    });
    if (!tagalogVoice) return;
    const utterance = new window.SpeechSynthesisUtterance(message);
    utterance.voice = tagalogVoice;
    utterance.lang = tagalogVoice.lang;
    utterance.rate = 0.96;
    window.speechSynthesis.speak(utterance);
  } catch (error) {
    console.warn('Could not speak the order alert:', error);
  }
}

async function announceNewOrder(order) {
  const customerName = order.name || 'Unnamed customer';
  const greeting = 'Hello Boss, may bago tayong order.';
  const sound = playNewOrderSound();
  speakOrderGreeting(greeting);
  toast(greeting + ' ' + customerName);

  if ('Notification' in window && Notification.permission === 'granted' &&
      !getAndroidLocalNotifications() && !state.webPushSubscriptionActive) {
    try {
      new Notification('Hello Boss! May bagong order.', {
        body: customerName + ' has a new order.',
        icon: 'app-icon.svg',
        tag: 'order-' + String(order.id || '')
      });
    } catch (error) {
      console.warn('Could not show browser notification:', error);
    }
  }
  await sound;
}

function base64UrlToUint8Array(value) {
  const padding = '='.repeat((4 - value.length % 4) % 4);
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const output = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) output[index] = raw.charCodeAt(index);
  return output;
}

async function setupWebPushSubscription() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) ||
      !window.isSecureContext || !state.supabase || getAndroidLocalNotifications()) {
    throw new Error('Web Push is unavailable in this browser or app.');
  }

  const registration = await navigator.serviceWorker.register('./service-worker.js');
  await navigator.serviceWorker.ready;
  const response = await fetch(SUPABASE_URL + '/functions/v1/order-push', {
    headers: { apikey: SUPABASE_ANON_KEY }
  });
  if (!response.ok) throw new Error('The Supabase Web Push function is not deployed.');
  const configuration = await response.json();
  if (!configuration.publicKey) throw new Error('The Supabase Web Push public key is not configured.');

  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: base64UrlToUint8Array(configuration.publicKey)
    });
  }

  const { error } = await state.supabase.from('push_subscriptions').upsert({
    endpoint: subscription.endpoint,
    subscription: subscription.toJSON(),
    updated_at: new Date().toISOString()
  }, { onConflict: 'endpoint' });
  if (error) throw error;
  state.webPushSubscriptionActive = true;
}

function handleServiceWorkerMessage(event) {
  const message = event.data;
  if (!message || message.type !== 'order-push' || !message.payload) return;

  const payload = message.payload;
  if (payload.kind === 'new_order') {
    announceNewOrder({ id: payload.orderId, name: payload.customerName });
    return;
  }
  if (payload.kind === 'daily_reminder') {
    const body = String(payload.body || '');
    if ('Notification' in window && Notification.permission === 'granted') {
      try {
        new Notification('Daily order reminder', {
          body: body,
          icon: 'app-icon.svg',
          tag: String(payload.tag || 'daily-order-reminder')
        });
      } catch (error) {
        console.warn('Could not show the daily order reminder:', error);
      }
    } else {
      toast(body);
    }
  }
}

async function requestOrderNotificationPermission() {
  try {
    const plugin = getAndroidLocalNotifications();
    let granted = false;
    if (plugin) {
      await ensureAndroidNotificationChannels(plugin);
      granted = await requestAndroidNotificationPermission(plugin);
    } else if ('Notification' in window) {
      const permission = Notification.permission === 'granted'
        ? 'granted'
        : await Notification.requestPermission();
      granted = permission === 'granted';
    }

    window.localStorage.setItem('computerBossNotificationOnboarding', granted ? 'enabled' : 'denied');
    closeModal('notificationSetupModal');
    if (!granted) {
      toast('Notifications were not enabled. You can allow them in your device or browser settings.');
      return;
    }
    toast('Order notifications are enabled.');
    if (!plugin) {
      try {
        await setupWebPushSubscription();
      } catch (error) {
        console.warn('Could not set up Web Push:', error);
        toast('Browser permission is on, but background push still needs Supabase setup.');
      }
    }
    await updateDailyActiveOrderReminder();
  } catch (error) {
    console.warn('Could not enable order notifications:', error);
    try {
      window.localStorage.setItem('computerBossNotificationOnboarding', 'denied');
    } catch (storageError) {
      console.warn('Could not save notification setup state:', storageError);
    }
    closeModal('notificationSetupModal');
    toast('Could not enable notifications. Check your device or browser settings.');
  }
}

async function showNotificationOnboarding() {
  const plugin = getAndroidLocalNotifications();
  try {
    const granted = plugin
      ? await hasAndroidNotificationPermission(plugin)
      : ('Notification' in window && Notification.permission === 'granted');
    if (granted || !plugin && !('Notification' in window)) return;
    if (window.localStorage.getItem('computerBossNotificationOnboarding')) return;
    window.localStorage.setItem('computerBossNotificationOnboarding', 'shown');
    openModal('notificationSetupModal');
  } catch (error) {
    console.warn('Could not check notification setup:', error);
  }
}

function checkDailyActiveOrderReminder() {
  if (!state.notificationPollingReady || document.hidden || getAndroidLocalNotifications() ||
      state.webPushSubscriptionActive) return;
  const parts = getManilaDateTimeParts(new Date());
  const slots = ['09:00', '11:30', '16:00'];
  const currentTime = parts.hour + ':' + parts.minute;
  if (slots.indexOf(currentTime) === -1) return;

  const reminderKey = 'computerBossDailyReminder-' + parts.year + parts.month + parts.day + '-' + currentTime;
  try {
    if (window.localStorage.getItem(reminderKey)) return;
    window.localStorage.setItem(reminderKey, 'sent');
  } catch (error) {
    console.warn('Could not save daily reminder state:', error);
    return;
  }

  const activeCount = state.orders.filter(
    (order) => ['Draft', 'Cancelled', 'Completed'].indexOf(order.status) === -1
  ).length;
  const message = 'Hello Boss, may ' + activeCount + ' active orders tayo ngayon.';
  if ('Notification' in window && Notification.permission === 'granted' && !getAndroidLocalNotifications()) {
    try {
      new Notification('Daily order reminder', { body: message, icon: 'app-icon.svg', tag: reminderKey });
      return;
    } catch (error) {
      console.warn('Could not show the daily order reminder:', error);
    }
  }
  toast(message);
}

async function showIncomingOrderNotification(order) {
  state.orderNotificationQueue = state.orderNotificationQueue.then(async function () {
    await announceNewOrder(order);
    await notifyNewOrder(order);
  }).catch(function (error) {
    console.warn('Could not process the new order notification:', error);
  });
  return state.orderNotificationQueue;
}

function setupOrderRealtimeNotifications() {
  if (!state.supabase || !state.supabase.channel) return;
  if (state.orderRealtimeChannel) return;

  state.orderRealtimeChannel = state.supabase
    .channel('order-realtime-notifications')
    .on('postgres_changes', {
      event: 'INSERT',
      schema: 'public',
      table: 'orders'
    }, function (payload) {
      const order = payload.new;
      if (!order || order.archived) return;

      const orderId = String(order.id || '');
      if (orderId && state.notifiedOrderIds.has(orderId)) return;
      if (orderId) state.notifiedOrderIds.add(orderId);
      if (orderId && state.ownOrderIds.has(orderId)) {
        state.ownOrderIds.delete(orderId);
        return;
      }

      const signature = getOrderNotificationSignature(order);
      const ownIndex = state.ownOrderSignatures.indexOf(signature);
      if (ownIndex !== -1) {
        state.ownOrderSignatures.splice(ownIndex, 1);
        return;
      }

      if (!state.webPushSubscriptionActive) showIncomingOrderNotification(order);
      refreshData(false);
    })
    .subscribe();
}

function setupOrderNotificationPolling() {
  if (state.notificationPollTimer) return;
  state.notificationPollTimer = window.setInterval(function () {
    if (document.hidden) return;
    refreshData(false);
  }, 5000);
}

function toast(message) {
  const el = $('toast');
  if (!el) { console.log(message); return; }
  el.textContent = message;
  el.classList.add('show');
  window.clearTimeout(toast._t);
  toast._t = window.setTimeout(() => el.classList.remove('show'), 3200);
}

function openModal(id) {
  const m = $(id);
  if (!m) return;
  m.classList.add('open');
  m.setAttribute('aria-hidden', 'false');
  document.body.classList.add('modal-open');
}

function closeModal(id) {
  const m = $(id);
  if (!m) return;
  m.classList.remove('open');
  m.setAttribute('aria-hidden', 'true');
  if (!document.querySelector('.modal-backdrop.open')) document.body.classList.remove('modal-open');
}

function setConnected(isConnected, message) {
  const dot = $('connectionDot');
  const label = $('connectionText');
  if (dot && dot.parentElement) dot.parentElement.classList.toggle('connected', Boolean(isConnected));
  if (label) label.textContent = message || (isConnected ? 'Connected' : 'Not connected');
}

function confirmedPaymentsTotal(orderId) {
  return state.payments
    .filter((p) => String(p.orderId) === String(orderId) && isCollectedPaymentStatus(p.status, p.method))
    .reduce((sum, p) => sum + Number(p.amount || 0), 0);
}

function getOrderBalance(order) {
  if (!order) return 0;
  return Math.max(0, Number(order.invoiceAmount || 0) - confirmedPaymentsTotal(order.id));
}

function getOrderItems(order) {
  if (Array.isArray(order.items)) return order.items;
  return [];
}

function formatOrderItems(order) {
  return getOrderItems(order).map((i) => `${i.name || 'Item'} × ${i.qty || 1}`).join(', ') || '—';
}

function getOrderPaymentType(order) {
  const methodTotals = new Map();
  state.payments.forEach(function (payment) {
    if (payment.archived || String(payment.orderId) !== String(order.id)) return;
    const rawMethod = String(payment.method || '').trim();
    if (!rawMethod || isRPPaymentMethod(rawMethod)) return;
    const method = isFinancingPaymentMethod(rawMethod) ? getFinancingMethodKey(rawMethod) : rawMethod;
    const amount = Number(payment.amount || 0);
    methodTotals.set(method, (methodTotals.get(method) || 0) + (Number.isFinite(amount) ? amount : 0));
  });

  const financingTotals = new Map(Array.from(methodTotals.entries()).filter(function (entry) {
    return isFinancingPaymentMethod(entry[0]);
  }));
  const candidates = financingTotals.size ? financingTotals : methodTotals;
  const largest = Array.from(candidates.entries()).sort(function (a, b) {
    return b[1] - a[1] || a[0].localeCompare(b[0]);
  })[0];
  return largest ? largest[0] : 'No payment';
}

// -----------------------------------------------------------------------------
// Backend Communication (Supabase)
// -----------------------------------------------------------------------------

async function refreshData(showMessage, force) {
  if (showMessage === undefined) showMessage = true;
  if (!state.supabase) {
    setConnected(false, state.orders.length ? 'Offline data' : 'Backend unavailable');
    if (showMessage) toast('The database client is unavailable. Check your internet connection and reload.');
    return false;
  }

  if (state.refreshPromise) {
    if (force) state.refreshQueued = true;
    return state.refreshPromise;
  }

  const request = (async function () {
    try {
      const { data: orders, error: ordersErr } = await state.supabase
        .from('orders').select('*').eq('archived', false).order('updatedAt', { ascending: false });

      if (ordersErr) throw ordersErr;

      const { data: payments, error: paymentsErr } = await state.supabase
        .from('payments').select('*').eq('archived', false).order('createdAt', { ascending: false });

      if (paymentsErr) throw paymentsErr;

      const previousOrderIds = new Set(state.orders.map(function (order) {
        return String(order.id || '');
      }).filter(Boolean));
      const incomingOrders = (orders || []).filter(function (order) {
        return order && !order.archived &&
          !previousOrderIds.has(String(order.id || ''));
      });

      if (!state.notificationPollingReady) {
        state.notificationPollingReady = true;
        incomingOrders.forEach(function (order) {
          if (order.id) state.notifiedOrderIds.add(String(order.id));
        });
      } else {
        incomingOrders.forEach(function (order) {
          const orderId = String(order.id || '');
          if (!orderId || state.notifiedOrderIds.has(orderId)) return;

          if (state.ownOrderIds.has(orderId)) {
            state.ownOrderIds.delete(orderId);
            state.notifiedOrderIds.add(orderId);
            return;
          }

          const signature = getOrderNotificationSignature(order);
          const ownIndex = state.ownOrderSignatures.indexOf(signature);
          if (ownIndex !== -1) {
            state.ownOrderSignatures.splice(ownIndex, 1);
            state.notifiedOrderIds.add(orderId);
            return;
          }

          state.notifiedOrderIds.add(orderId);
          if (!state.webPushSubscriptionActive) showIncomingOrderNotification(order);
        });
      }

      state.orders = orders || [];
      state.payments = payments || [];
      persistCachedAppData();

      setConnected(true, 'Connected');
      renderEverything();
      renderAdminOrders();
      checkDailyActiveOrderReminder();
      updateDailyActiveOrderReminder();
      return true;
    } catch (error) {
      setConnected(false, state.orders.length ? 'Offline data' : 'Connection error');
      if (showMessage) toast(error.message);
      return false;
    }
  })();
  state.refreshPromise = request;

  try {
    return await request;
  } finally {
    if (state.refreshPromise === request) {
      state.refreshPromise = null;
    }
    if (state.refreshQueued) {
      state.refreshQueued = false;
      window.setTimeout(function () { refreshData(false, true); }, 0);
    }
  }
}

function loadCachedAppData() {
  try {
    const saved = window.localStorage.getItem(APP_DATA_CACHE_KEY);
    if (!saved) return false;
    const cache = JSON.parse(saved);
    if (!cache || !Array.isArray(cache.orders) || !Array.isArray(cache.payments)) {
      console.warn('Saved offline order data has an invalid format.');
      return false;
    }

    state.orders = cache.orders;
    state.payments = cache.payments;
    state.notificationPollingReady = true;
    state.orders.forEach(function (order) {
      if (order && order.id) state.notifiedOrderIds.add(String(order.id));
    });
    return true;
  } catch (error) {
    console.warn('Could not load saved offline order data:', error);
    return false;
  }
}

function persistCachedAppData() {
  try {
    window.localStorage.setItem(APP_DATA_CACHE_KEY, JSON.stringify({
      orders: state.orders,
      payments: state.payments,
      savedAt: new Date().toISOString()
    }));
  } catch (error) {
    console.warn('Could not save offline order data:', error);
  }
}

// -----------------------------------------------------------------------------
// Rendering
// -----------------------------------------------------------------------------

function renderEverything() {
  renderDashboardStats();
  renderOrders();
  renderPaymentRecords();
}

function renderDashboardStats() {
  const activeOrders = state.orders.filter(
    (o) => ['Draft', 'Cancelled', 'Completed'].indexOf(o.status) === -1
  );
  const collected = state.payments
    .filter((p) => isCollectedPaymentStatus(p.status, p.method))
    .reduce((sum, p) => sum + Number(p.amount || 0), 0);
  const outstanding = state.orders
    .filter((o) => o.status !== 'Cancelled')
    .reduce((sum, o) => sum + getOrderBalance(o), 0);

  $('statTotal').textContent = state.orders.length;
  $('statOngoing').textContent = activeOrders.length;
  $('statCollected').textContent = money(collected);
  $('statBalance').textContent = money(outstanding);
}

function getStatusClass(status) {
  return String(status || 'ongoing').toLowerCase().replace(/\s+/g, '-');
}

function createOrderCard(order) {
  const balance = getOrderBalance(order);
  const itemText = formatOrderItems(order);
  const paymentType = getOrderPaymentType(order);
  const address = [order.barangay, order.city, order.province, order.landmark]
    .filter(Boolean).join(', ') || 'Address not provided';
  const contacts = [order.contact1, order.contact2].filter(Boolean).map(escapeHTML).join(' / ');
  const handlerText = order.handler ? ' · ' + escapeHTML(order.handler) : '';
  const changes = String(order.changes || '').trim();
  const notes = String(order.notes || '').trim();
  const orderHighlights = [
    changes
      ? '<div class="card-highlight"><span class="card-highlight-label">Changes</span><strong class="card-highlight-value">' + escapeHTML(changes) + '</strong></div>'
      : '',
    notes
      ? '<div class="card-highlight notes"><span class="card-highlight-label">Notes</span><strong class="card-highlight-value">' + escapeHTML(notes) + '</strong></div>'
      : ''
  ].join('');
  const statuses = ['Ongoing', 'Ready for Pickup', 'For Delivery', 'Shipped', 'Completed', 'Cancelled'];
  const currentStatus = order.status || order.orderStatus || 'Ongoing';
  const statusOptions = statuses.map(function (status) {
    return '<button type="button" class="card-menu-item' + (status === currentStatus ? ' active' : '') +
      '" data-update-status="' + escapeHTML(order.id) + '" data-status="' + escapeHTML(status) + '">' +
      '<span class="menu-status-dot ' + getStatusClass(status) + '"></span>' + escapeHTML(status) + '</button>';
  }).join('');

  return '' +
    '<article class="order-card" data-order-id="' + escapeHTML(order.id) + '">' +
      '<div class="card-top">' +
        '<span class="status-pill ' + getStatusClass(currentStatus) + '">' + escapeHTML(currentStatus) + '</span>' +
        '<div class="card-meta">' +
          '<strong class="card-payment-method">' + escapeHTML(paymentType) + '</strong>' +
          '<span class="card-date card-date-pair"><span><b>OD</b> ' + escapeHTML(formatDateDisplay(order.date) || '—') + '</span><span><b>FD</b> ' + escapeHTML(formatDateDisplay(order.fulfillmentDate) || '—') + '</span></span>' +
        '</div>' +
        '<div class="card-menu-wrap">' +
          '<button class="card-more-button" type="button" data-card-menu="' + escapeHTML(order.id) + '" aria-label="Order actions" aria-expanded="false">...</button>' +
          '<div class="card-menu card-actions-menu" data-card-actions-menu="' + escapeHTML(order.id) + '" hidden>' +
            '<button type="button" class="card-menu-item" data-open-customer-payments="' + escapeHTML(order.id) + '"><span>Payments</span></button>' +
            '<button type="button" class="card-menu-item" data-edit="' + escapeHTML(order.id) + '"><span>Edit order</span></button>' +
            '<button type="button" class="card-menu-item danger" data-delete="' + escapeHTML(order.id) + '"><span>Delete order</span></button>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="customer-name">' + escapeHTML(order.name || 'Unnamed customer') + '</div>' +
      '<p class="card-contact">' + (contacts || 'No contact number') + '</p>' +
      '<p class="card-address">' + escapeHTML(address) + '</p>' +
      (orderHighlights ? '<div class="card-highlights">' + orderHighlights + '</div>' : '') +
      '<div class="card-divider"></div>' +
      '<div class="card-detail"><span>Item</span><strong>' + escapeHTML(itemText) + '</strong></div>' +
      '<div class="card-detail"><span>Invoice</span><strong>' + money(order.invoiceAmount) + '</strong></div>' +
      '<div class="card-detail"><span>Downpayment</span><strong>' + money(order.downpayment) + '</strong></div>' +
      '<div class="card-balance">' +
        '<span>Balance</span>' +
        '<strong class="balance-value ' + (balance === 0 ? 'zero' : '') + '">' + money(balance) + '</strong>' +
      '</div>' +
      '<p class="card-meta">Seller: ' + escapeHTML(order.seller || '—') + ' · ' + escapeHTML(order.orderType || '—') + handlerText + '</p>' +
      '<div class="card-actions">' +
        '<button class="card-action" type="button" data-pay="' + escapeHTML(order.id) + '">₱ Pay</button>' +
        '<div class="card-status-control">' +
          '<button class="card-action card-status-button" type="button" data-status-menu="' + escapeHTML(order.id) + '" aria-expanded="false">Status</button>' +
          '<div class="card-menu card-status-menu" data-card-status-menu="' + escapeHTML(order.id) + '" hidden>' +
            statusOptions +
          '</div>' +
        '</div>' +
      '</div>' +
    '</article>';
}

function renderOrders() {
  const recentOrdersElement = $('recentOrders');
  if (!recentOrdersElement) return;

  const searchText = ($('orderSearch') && $('orderSearch').value || '').trim().toLowerCase();
  const selectedStatus = ($('orderStatusFilter') && $('orderStatusFilter').value) || 'all';
  const selectedSeller = ($('orderSellerFilter') && $('orderSellerFilter').value) || 'all';

  const filtered = state.orders.filter(function (order) {
    const haystack = [order.name, order.contact1, order.contact2, order.province, order.city, order.barangay, order.seller, order.status]
      .concat(getOrderItems(order).map(function (i) { return i.name; })).join(' ').toLowerCase();

    const matchesSearch = !searchText || haystack.indexOf(searchText) !== -1;
    const matchesStatus = selectedStatus === 'all' || order.status === selectedStatus;
    const matchesSeller = selectedSeller === 'all' || (selectedSeller === 'Others'
      ? STANDARD_SELLERS.indexOf(order.seller) === -1
      : order.seller === selectedSeller);
    return matchesSearch && matchesStatus && matchesSeller;
  }).sort(function (a, b) {
    return String(b.updatedAt || b.date || '').localeCompare(String(a.updatedAt || a.date || ''));
  });

  recentOrdersElement.innerHTML = filtered.map(createOrderCard).join('');
  $('ordersEmpty').classList.toggle('hidden', filtered.length > 0 || state.orders.length === 0);
  $('dashboardEmpty').classList.toggle('hidden', state.orders.length > 0);
}

function navigate(viewName) {
  document.body.classList.toggle('admin-mode', viewName === 'admin');
  document.querySelectorAll('.view').forEach(function (v) { v.classList.toggle('active', v.id === 'view-' + viewName); });
  document.querySelectorAll('.nav-link').forEach(function (b) { b.classList.toggle('active', b.dataset.view === viewName); });

  const titles = { dashboard: ['OVERVIEW', 'Dashboard'], payments: ['COLLECTIONS', 'Payments'], admin: ['ORDERS OVERVIEW', 'Admin Dashboard'] };
  let t = titles[viewName] || titles.dashboard;
  if (viewName === 'payments' && state.selectedPaymentCustomer) {
    const customer = getPaymentCustomerGroups().find(function (item) {
      return item.key === state.selectedPaymentCustomer;
    });
    if (customer) t = ['CUSTOMER DASHBOARD', customer.name + "'s Dashboard"];
  }
  $('pageEyebrow').textContent = t[0];
  $('pageTitle').textContent = t[1];
}

// -----------------------------------------------------------------------------
// Order form
// -----------------------------------------------------------------------------
function resetOrderForm() {
  $('orderForm').reset();
  $('editOrderId').value = '';
  $('orderDate').value = todayISO();
  $('fulfillmentDate').value = todayISO();
  $('downpayment').value = '0';
  $('downpayment').disabled = false;
  $('downpaymentMethod').value = 'Cash';
  $('downpaymentMethod').disabled = false;
  $('orderStatus').value = 'Ongoing';
  setHTML('itemsContainer', '');
  addItemRow();
  $('city').disabled = true;
  $('barangay').disabled = true;
  setHTML('city', '<option value="">Select city / municipality</option>');
  setHTML('barangay', '<option value="">Select barangay</option>');
  $('handlerWrap').classList.add('hidden');
  $('handlerOtherWrap').classList.add('hidden');
  $('sellerOtherWrap').classList.add('hidden');
  $('orderModalTitle').textContent = 'Create New Order';
  updateOrderStatusOptions();
}

function addItemRow(item) {
  item = item || {};
  const row = document.createElement('div');
  row.className = 'item-row';
  row.dataset.details = String(item.details || '');
  const isCustom = item.name && ITEM_OPTIONS.indexOf(item.name) === -1;
  const selectValue = isCustom ? ITEM_OTHER_VALUE : (item.name || '');

  let optionHTML = '<option value="">Select item</option>';
  ITEM_OPTIONS.forEach(function (opt) { optionHTML += '<option value="' + escapeHTML(opt) + '">' + escapeHTML(opt) + '</option>'; });
  optionHTML += '<option value="' + ITEM_OTHER_VALUE + '">Other (custom item)</option>';

  row.innerHTML =
    '<label class="item-name-wrap">Item<select class="item-name" required>' + optionHTML + '</select></label>' +
    '<label class="item-qty-wrap">Qty<input class="item-qty" type="number" min="1" step="1" required value="' + escapeHTML(item.qty || 1) + '"></label>' +
    '<button class="remove-row" type="button" aria-label="Remove item">×</button>' +
    '<label class="item-custom-wrap ' + (isCustom ? '' : 'hidden') + '">Custom Item Name<input class="item-custom" type="text" placeholder="Enter custom item name" value="' + escapeHTML(isCustom ? item.name : '') + '"></label>';

  const select = row.querySelector('.item-name');
  const customWrap = row.querySelector('.item-custom-wrap');
  const customInput = row.querySelector('.item-custom');
  select.value = selectValue;
  customInput.required = Boolean(isCustom);

  select.addEventListener('change', function () {
    const isOther = select.value === ITEM_OTHER_VALUE;
    customWrap.classList.toggle('hidden', !isOther);
    customInput.required = isOther;
    if (isOther) customInput.focus();
  });

  row.querySelector('.remove-row').addEventListener('click', function () {
    if ($('itemsContainer').children.length > 1) { row.remove(); } 
    else { toast('At least one item is required.'); }
  });

  $('itemsContainer').appendChild(row);
}

function collectItems() {
  return Array.prototype.slice.call($('itemsContainer').querySelectorAll('.item-row'))
    .map(function (row) {
      const select = row.querySelector('.item-name');
      const customInput = row.querySelector('.item-custom');
      const name = select.value === ITEM_OTHER_VALUE ? customInput.value.trim() : select.value.trim();
      return { name: name, qty: Number(row.querySelector('.item-qty').value), details: row.dataset.details || '' };
    }).filter(function (item) { return item.name; });
}

function updateHandlerOptions() {
  const orderType = $('orderType').value;
  const options = orderType === 'Delivery' ? DELIVERY_RIDERS : orderType === 'Shipping' ? SHIPPING_COURIERS : [];
  const handlerWrap = $('handlerWrap');
  const otherWrap = $('handlerOtherWrap');
  const handlerSelect = $('handler');

  handlerWrap.classList.toggle('hidden', options.length === 0);
  handlerSelect.innerHTML = options.map(function (option) { return '<option value="' + escapeHTML(option) + '">' + escapeHTML(option) + '</option>'; }).join('');
  otherWrap.classList.toggle('hidden', !options.length || handlerSelect.value !== 'Others');
  $('handlerOther').value = '';
}

function updateHandlerOtherVisibility() { $('handlerOtherWrap').classList.toggle('hidden', $('handler').value !== 'Others'); }
function updateSellerOtherVisibility() { $('sellerOtherWrap').classList.toggle('hidden', $('seller').value !== 'Others'); }

function getOrderFormBalance() {
  const orderId = $('editOrderId').value;
  const invoiceAmount = Number($('invoiceAmount').value || 0);
  const collected = orderId ? confirmedPaymentsTotal(orderId) : Number($('downpayment').value || 0);
  return Math.max(0, invoiceAmount - collected);
}

function updateOrderStatusOptions() {
  const statusSelect = $('orderStatus');
  if (!statusSelect) return;
  const completedOption = Array.from(statusSelect.options).find(function (option) { return option.value === 'Completed'; });
  if (!completedOption) return;

  const canComplete = getOrderFormBalance() === 0;
  completedOption.disabled = !canComplete;
  completedOption.title = canComplete ? '' : 'Clear the order balance before completing this order.';
  if (!canComplete && statusSelect.value === 'Completed') statusSelect.value = 'Ongoing';
}

function collectOrder(statusOverride) {
  const sellerChoice = $('seller').value;
  const seller = sellerChoice === 'Others' ? $('sellerOther').value.trim() : sellerChoice;
  const handlerChoice = $('handler').value;
  const handler = handlerChoice === 'Others' ? $('handlerOther').value.trim() : handlerChoice;

  return {
    id: $('editOrderId').value || undefined,
    date: $('orderDate').value,
    fulfillmentDate: $('fulfillmentDate').value,
    name: $('customerName').value.trim(),
    contact1: $('contact1').value.trim(),
    contact2: $('contact2').value.trim(),
    province: ($('province').selectedOptions[0] || {}).textContent || '',
    provinceCode: $('province').value,
    city: ($('city').selectedOptions[0] || {}).textContent || '',
    cityCode: $('city').value,
    barangay: ($('barangay').selectedOptions[0] || {}).textContent || '',
    barangayCode: $('barangay').value,
    landmark: $('landmark').value.trim(),
    items: collectItems(),
    changes: $('changes').value.trim(),
    notes: $('notes').value.trim(),
    orderType: $('orderType').value,
    handler: $('orderType').value === 'Pickup' ? '' : handler,
    seller: seller,
    status: statusOverride !== undefined ? statusOverride : $('orderStatus').value,
    invoiceAmount: Number($('invoiceAmount').value || 0),
    downpayment: Number($('downpayment').value || 0),
    updatedAt: new Date().toISOString(),
  };
}

function validateOrder(order, isDraft) {
  if (!isDraft && !$('orderForm').reportValidity()) return false;
  if (!order.name) { toast('Customer name is required.'); return false; }
  if (!order.items.length) { toast('Please add at least one item.'); return false; }
  if (!order.seller) { toast('Please select or enter the seller name.'); return false; }
  if (order.orderType !== 'Pickup' && !order.handler) { toast('Please select or enter the rider or courier.'); return false; }
  if (order.invoiceAmount < 0 || order.downpayment < 0) { toast('Invoice and downpayment cannot be negative.'); return false; }
  if (order.downpayment > order.invoiceAmount) { return window.confirm('The downpayment is greater than the invoice amount. Continue?'); }
  return true;
}

async function saveOrder(status) {
  const isEditing = Boolean($('editOrderId').value);
  const isDraft = status === 'Draft';
  // Editing must always use the value currently selected in the form.
  const order = collectOrder(isEditing ? $('orderStatus').value : status);
  const isNewOrder = !order.id;
  if (!validateOrder(order, isDraft)) return;
  if (order.status === 'Completed' && getOrderFormBalance() !== 0) {
    updateOrderStatusOptions();
    toast('This order cannot be completed while the balance is not zero.');
    return;
  }

  try {
    if (order.id) {
      const { error } = await state.supabase.from('orders').update(order).eq('id', order.id);
      if (error) throw error;
      if (order.status === 'Cancelled') {
        const { error: paymentError } = await state.supabase.from('payments').delete().eq('orderId', order.id);
        if (paymentError) throw paymentError;
        state.payments = state.payments.filter(function (payment) {
          return String(payment.orderId) !== String(order.id);
        });
      }
      const orderIndex = state.orders.findIndex(function (item) { return String(item.id) === String(order.id); });
      if (orderIndex !== -1) {
        state.orders[orderIndex] = Object.assign({}, state.orders[orderIndex], order);
        renderEverything();
      }
    } else {
      delete order.id;
      if (!isDraft) state.ownOrderSignatures.push(getOrderNotificationSignature(order));
      const { data, error } = await state.supabase.from('orders').insert([order]).select();
      if (error) throw error;
      
      const newOrderId = data[0].id;
      if (!isDraft) state.ownOrderIds.add(String(newOrderId));
      order.id = newOrderId;
      if (order.downpayment > 0) {
        await state.supabase.from('payments').insert([{
          orderId: newOrderId,
          method: $('downpaymentMethod').value,
          amount: order.downpayment,
          status: 'Confirmed',
          dateSettled: order.date || '',
          archived: false
        }]);
      }
    }
    
    closeModal('orderModal');
    toast(isDraft ? 'Draft saved successfully.' : 'Order saved successfully.');
    if (isNewOrder && !isDraft && !state.webPushSubscriptionActive) showIncomingOrderNotification(order);
    await refreshData(false);
  } catch (error) {
    toast(error.message);
  }
}

async function editOrder(orderId) {
  const order = state.orders.find(function (item) { return String(item.id) === String(orderId); });
  if (!order) return;

  resetOrderForm();
  $('editOrderId').value = order.id;
  $('orderDate').value = order.date || todayISO();
  $('fulfillmentDate').value = order.fulfillmentDate || order.date || todayISO();
  $('customerName').value = order.name || '';
  $('contact1').value = order.contact1 || '';
  $('contact2').value = order.contact2 || '';
  $('landmark').value = order.landmark || '';
  $('changes').value = order.changes || '';
  $('notes').value = order.notes || '';
  $('orderType').value = order.orderType || 'Pickup';
  $('invoiceAmount').value = order.invoiceAmount || 0;
  $('downpayment').value = order.downpayment || 0;
  $('downpayment').disabled = true;
  const initialPayment = state.payments.find(function (payment) {
    return String(payment.orderId) === String(order.id) && isCollectedPaymentStatus(payment.status, payment.method) && Number(payment.amount) === Number(order.downpayment);
  });
  const downpaymentMethod = $('downpaymentMethod');
  const savedMethod = initialPayment && initialPayment.method;
  if (savedMethod && !Array.from(downpaymentMethod.options).some(function (option) { return option.value === savedMethod; })) {
    const legacyOption = document.createElement('option');
    legacyOption.value = savedMethod;
    legacyOption.textContent = savedMethod;
    downpaymentMethod.appendChild(legacyOption);
  }
  downpaymentMethod.value = savedMethod || 'Cash';
  $('downpaymentMethod').disabled = true;
  $('orderStatus').value = order.status || order.orderStatus || 'Ongoing';
  updateOrderStatusOptions();

  if (STANDARD_SELLERS.indexOf(order.seller) !== -1) { $('seller').value = order.seller; } 
  else { $('seller').value = 'Others'; $('sellerOther').value = order.seller || ''; }
  updateSellerOtherVisibility();

  const items = getOrderItems(order);
  setHTML('itemsContainer', '');
  if (items.length) items.forEach(addItemRow); else addItemRow();

  updateHandlerOptions();
  if (order.handler) {
    const handlerExists = Array.prototype.some.call($('handler').options, function (opt) { return opt.value === order.handler; });
    if (handlerExists) { $('handler').value = order.handler; } 
    else { $('handler').value = 'Others'; $('handlerOther').value = order.handler; }
  }
  updateHandlerOtherVisibility();

  $('orderModalTitle').textContent = 'Edit Order';
  openModal('orderModal');
  await loadProvinces(order);
}

async function deleteOrder(orderId) {
  const order = state.orders.find(function (item) { return String(item.id) === String(orderId); });
  if (!order) return;

  const ok = window.confirm('Delete the order for ' + order.name + '?\n\nThe order will be archived and its payment records deleted.');
  if (!ok) return;

  try {
    const { error: paymentError } = await state.supabase.from('payments').delete().eq('orderId', orderId);
    if (paymentError) throw paymentError;
    const { error } = await state.supabase.from('orders').update({ archived: true }).eq('id', orderId);
    if (error) throw error;
    toast('Order archived successfully.');
    await refreshData(false);
  } catch (error) {
    toast(error.message);
  }
}

async function deletePayment(paymentId) {
  const payment = state.payments.find(function (item) { return String(item.id) === String(paymentId); });
  if (!payment) {
    toast('This payment could not be found. Refresh and try again.');
    return;
  }

  const ok = window.confirm('Delete this payment of ' + money(payment.amount) + '?\n\nThis action cannot be undone.');
  if (!ok) return;

  try {
    const { data, error } = await state.supabase.from('payments').delete().eq('id', paymentId).select('id');
    if (error) throw error;
    if (!data || !data.length) throw new Error('The payment was not deleted. Refresh and try again.');
    state.payments = state.payments.filter(function (item) { return String(item.id) !== String(paymentId); });
    persistCachedAppData();
    renderEverything();
    toast('Payment deleted successfully.');
    await refreshData(false);
  } catch (error) {
    toast(error.message);
  }
}

async function updateOrderStatus(orderId, newStatus) {
  const order = state.orders.find(function (item) { return String(item.id) === String(orderId); });
  if (!order || newStatus === (order.status || order.orderStatus)) return;

  if (newStatus === 'Completed' && getOrderBalance(order) !== 0) {
    toast('This order cannot be completed while the balance is not zero.');
    return;
  }

  try {
    const updates = { status: newStatus, updatedAt: new Date().toISOString() };
    const { error } = await state.supabase.from('orders').update(updates).eq('id', orderId);
    if (error) throw error;

    if (newStatus === 'Cancelled') {
      const { error: paymentError } = await state.supabase.from('payments').delete().eq('orderId', orderId);
      if (paymentError) throw paymentError;
      state.payments = state.payments.filter(function (payment) {
        return String(payment.orderId) !== String(orderId);
      });
    }

    const orderIndex = state.orders.findIndex(function (item) { return String(item.id) === String(orderId); });
    if (orderIndex !== -1) {
      state.orders[orderIndex] = Object.assign({}, state.orders[orderIndex], updates);
    }
    renderEverything();
    toast('Order status changed to ' + newStatus + '.');
  } catch (error) {
    toast(error.message);
  }
}

// -----------------------------------------------------------------------------
// Payments
// -----------------------------------------------------------------------------
function renderPaymentSummary(order) {
  const balance = getOrderBalance(order);
  $('payInvoice').textContent = money(order.invoiceAmount);
  $('payDownpayment').textContent = money(order.downpayment);
  $('payBalance').textContent = money(balance);
  $('payBalance').classList.toggle('zero', balance === 0);
}

function renderPaymentHistory(orderId) {
  const history = state.payments.filter(function (p) { return String(p.orderId) === String(orderId); });

  if (!history.length) {
    setHTML('paymentHistory', '<p class="field-hint">No payments recorded yet.</p>');
    return;
  }

  setHTML('paymentHistory', history.sort(function (a, b) { return String(a.createdAt || '').localeCompare(String(b.createdAt || '')); })
    .map(function (payment) {
      return '<div class="history-row">' +
        '<div><strong>' + escapeHTML(payment.method || 'Payment') + '</strong><br>' +
          '<span>' + escapeHTML(formatDateDisplay(payment.dateSettled) || 'Not settled') + ' · ' + escapeHTML(payment.status || 'Pending') + '</span></div>' +
        '<strong>' + money(payment.amount) + '</strong>' +
        '</div>';
    }).join(''));
}

function openPaymentTypeChooser(orderId) {
  const order = state.orders.find(function (item) { return String(item.id) === String(orderId); });
  if (!order) return;
  $('paymentTypeModal').dataset.orderId = order.id;
  $('paymentTypeCustomer').textContent = order.name || 'Customer';
  openModal('paymentTypeModal');
}

function openPayment(orderId, paymentType) {
  const order = state.orders.find(function (item) { return String(item.id) === String(orderId); });
  if (!order) return;

  $('paymentModal').dataset.editPaymentId = '';
  $('paymentModal').dataset.paymentType = paymentType;
  $('paymentModalTitle').textContent = 'Make Payment';
  $('paymentFormSectionTitle').textContent = 'Add Payment';
  $('addPaymentRowBtn').hidden = false;
  $('savePaymentsBtn').textContent = 'Save Payments';
  $('paymentOrderId').value = order.id;
  $('paymentCustomer').textContent = order.name || 'Customer';
  renderPaymentSummary(order);
  renderPaymentHistory(order.id);
  setHTML('paymentRows', '');
  addPaymentRow(paymentType);
  openModal('paymentModal');
}

function openEditPayment(paymentId) {
  const payment = state.payments.find(function (item) { return String(item.id) === String(paymentId); });
  if (!payment) {
    toast('This payment could not be found. Refresh and try again.');
    return;
  }
  const order = state.orders.find(function (item) { return String(item.id) === String(payment.orderId); });
  if (!order) {
    toast('The order for this payment could not be found.');
    return;
  }

  const paymentType = isFinancingPaymentMethod(payment.method) ? 'financing' : 'straight';
  const modal = $('paymentModal');
  modal.dataset.editPaymentId = String(payment.id);
  modal.dataset.paymentType = paymentType;
  $('paymentOrderId').value = order.id;
  $('paymentCustomer').textContent = order.name || 'Customer';
  $('paymentModalTitle').textContent = 'Edit Payment';
  $('paymentFormSectionTitle').textContent = 'Edit Payment Details';
  $('addPaymentRowBtn').hidden = true;
  $('savePaymentsBtn').textContent = 'Save Changes';
  renderPaymentSummary(order);
  renderPaymentHistory(order.id);
  setHTML('paymentRows', '');

  const row = addPaymentRow(paymentType);
  row.querySelector('.pay-method').value = payment.method || '';
  row.querySelector('.pay-method-trigger').textContent = payment.method || 'Select payment method';
  row.querySelector('.pay-amount').value = payment.amount;
  row.querySelector('.pay-date').value = String(payment.dateSettled || '').slice(0, 10);
  refreshPaymentFormStatus(row, payment.status || 'Pending');
  row.querySelector('.remove-row').hidden = true;
  openModal('paymentModal');
}

function openCustomerPaymentsForOrder(orderId) {
  const order = state.orders.find(function (item) { return String(item.id) === String(orderId); });
  if (!order) return;

  const customerName = String(order.name || 'Unnamed customer').trim() || 'Unnamed customer';
  state.selectedPaymentCustomer = customerName.toLocaleLowerCase();
  state.selectedPaymentOrderId = String(order.id);
  navigate('payments');
  renderPaymentRecords();
}

function openCustomerDashboard(customerKey) {
  const customer = getPaymentCustomerGroups().find(function (item) {
    return item.key === customerKey;
  });
  if (!customer) return;

  state.selectedPaymentCustomer = customer.key;
  const latestOrder = customer.orders.slice().sort(function (a, b) {
    return String(b.date || '').localeCompare(String(a.date || ''));
  })[0];
  state.selectedPaymentOrderId = latestOrder ? String(latestOrder.id) : null;
  navigate('payments');
  renderCustomerPaymentDetail(customer);
}

function returnToMainDashboard() {
  const orderId = state.selectedPaymentOrderId;
  state.selectedPaymentCustomer = null;
  state.selectedPaymentOrderId = null;
  navigate('dashboard');

  if (!orderId) return;

  function findOrderCard() {
    return Array.prototype.find.call($('recentOrders').querySelectorAll('[data-order-id]'), function (card) {
      return card.dataset.orderId === orderId;
    });
  }

  let orderCard = findOrderCard();
  if (!orderCard) {
    $('orderSearch').value = '';
    $('orderStatusFilter').value = 'all';
    $('orderSellerFilter').value = 'all';
    renderOrders();
    orderCard = findOrderCard();
  }
  if (!orderCard) return;

  orderCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
  orderCard.classList.add('return-target');
  window.setTimeout(function () { orderCard.classList.remove('return-target'); }, 2200);
}

function getPaymentFormStatuses(method) {
  return isInstantStraightPaymentMethod(method)
    ? ['Pending', 'Credited']
    : ['Pending', 'Confirmed', 'Credited'];
}

function refreshPaymentFormStatus(row, preferredStatus) {
  const method = row.querySelector('.pay-method').value;
  const statusSelect = row.querySelector('.pay-status');
  if (isRPPaymentMethod(method)) {
    statusSelect.innerHTML = '<option value="Pending" selected>Deduction</option>';
    statusSelect.disabled = true;
    statusSelect.value = 'Pending';
    return;
  }
  statusSelect.disabled = false;
  const currentStatus = preferredStatus || statusSelect.value;
  const statuses = getPaymentFormStatuses(method);
  statusSelect.innerHTML = statuses.map(function (status) {
    const disabled = status === 'Credited' && !isInstantStraightPaymentMethod(method) && currentStatus === 'Pending' ? ' disabled' : '';
    return '<option value="' + status + '"' + disabled + '>' + (status === 'Confirmed' ? 'Confirm' : status) + '</option>';
  }).join('');
  statusSelect.value = statuses.indexOf(currentStatus) !== -1 ? currentStatus : 'Pending';
  if (statusSelect.value === 'Confirmed' || (statusSelect.value === 'Credited' && isInstantStraightPaymentMethod(method))) {
    const dateInput = row.querySelector('.pay-date');
    if (!dateInput.value) dateInput.value = todayISO();
  }
}

function closePayMethodMenu(menu) {
  if (!menu) return;
  menu.hidden = true;
  const control = menu._payMethodControl;
  if (control) control.appendChild(menu);
  menu._payMethodControl = null;
  menu.removeAttribute('style');
  const trigger = control && control.querySelector('.pay-method-trigger');
  if (trigger) trigger.setAttribute('aria-expanded', 'false');
}

function openPayMethodMenu(menu, trigger) {
  document.querySelectorAll('.pay-method-menu:not([hidden])').forEach(function (openMenu) {
    closePayMethodMenu(openMenu);
  });
  const control = trigger.parentElement;
  menu._payMethodControl = control;
  document.body.appendChild(menu);
  menu.hidden = false;
  trigger.setAttribute('aria-expanded', 'true');

  const rect = trigger.getBoundingClientRect();
  const viewportWidth = window.innerWidth || document.documentElement.clientWidth;
  const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
  const width = Math.max(140, Math.min(rect.width, viewportWidth - 16));
  const left = Math.max(8, Math.min(rect.left, viewportWidth - width - 8));
  menu.style.left = left + 'px';
  menu.style.right = 'auto';
  menu.style.width = width + 'px';
  menu.style.maxHeight = '220px';
  menu.style.bottom = 'auto';

  const menuHeight = Math.min(220, menu.scrollHeight || 220);
  const spaceBelow = viewportHeight - rect.bottom - 8;
  const openBelow = spaceBelow >= menuHeight;
  const top = openBelow
    ? rect.bottom + 4
    : Math.max(8, rect.top - menuHeight - 4);
  menu.style.top = top + 'px';
}

function addPaymentRow(paymentType) {
  paymentType = paymentType || $('paymentModal').dataset.paymentType || 'straight';
  const row = document.createElement('div');
  row.className = 'payment-row';
  const methods = paymentType === 'financing' ? FINANCING_PAYMENT_METHODS : STRAIGHT_PAYMENT_METHODS;
  const methodLabel = paymentType === 'financing' ? 'Financing Provider' : 'Crediting Account';
  const firstMethod = methods[0] || '';
  const customMethodOptions = methods.map(function (method) {
    return '<button type="button" class="pay-method-option" data-pay-method-option="' + escapeHTML(method) + '">' + escapeHTML(method) + '</button>';
  }).join('');

  row.innerHTML =
    '<label class="pay-method-wrap">' + methodLabel +
      '<span class="pay-method-control">' +
        '<button type="button" class="pay-method-trigger" data-pay-method-trigger aria-haspopup="listbox" aria-expanded="false">' + escapeHTML(firstMethod) + '</button>' +
        '<span class="pay-method-menu" role="listbox" hidden>' + customMethodOptions + '</span>' +
        '<input type="hidden" class="pay-method" value="' + escapeHTML(firstMethod) + '">' +
      '</span>' +
    '</label>' +
    '<label class="pay-amount-wrap">Amount<input class="pay-amount" type="number" min="0.01" step="0.01" required placeholder="0.00"></label>' +
    '<label class="pay-status-wrap">Status<select class="pay-status"></select></label>' +
    '<label class="pay-date-wrap">' + (paymentType === 'financing' ? 'Date Process' : 'Date Settled') + '<input class="pay-date" type="date" value=""></label>' +
    '<button class="remove-row" type="button" aria-label="Remove payment">×</button>';

  const statusSelect = row.querySelector('.pay-status');
  const dateInput = row.querySelector('.pay-date');
  refreshPaymentFormStatus(row, 'Pending');

  statusSelect.addEventListener('change', function () {
    if (statusSelect.value === 'Confirmed' || (statusSelect.value === 'Credited' && isInstantStraightPaymentMethod(row.querySelector('.pay-method').value))) {
      if (!dateInput.value) dateInput.value = todayISO();
    }
    // Rebuild the options so Credited becomes available after a delayed
    // payment has first been moved to Confirmed.
    refreshPaymentFormStatus(row, statusSelect.value);
  });

  row.querySelector('.remove-row').addEventListener('click', function () {
    if ($('paymentRows').children.length > 1) { row.remove(); } 
    else { toast('At least one payment row is required.'); }
  });

  $('paymentRows').appendChild(row);
  return row;
}

function addPaymentRowPreservingValues() {
  const existingValues = Array.prototype.slice.call($('paymentRows').querySelectorAll('.payment-row')).map(function (row) {
    return {
      method: row.querySelector('.pay-method').value,
      amount: row.querySelector('.pay-amount').value,
      status: row.querySelector('.pay-status').value,
      date: row.querySelector('.pay-date').value
    };
  });

  addPaymentRow();

  Array.prototype.slice.call($('paymentRows').querySelectorAll('.payment-row')).forEach(function (row, index) {
    const saved = existingValues[index];
    if (!saved) return;
    row.querySelector('.pay-method').value = saved.method;
    row.querySelector('.pay-method-trigger').textContent = saved.method;
    row.querySelector('.pay-amount').value = saved.amount;
    row.querySelector('.pay-date').value = saved.date;
    refreshPaymentFormStatus(row, saved.status);
  });
}

async function savePayments(event) {
  event.preventDefault();
  const orderId = $('paymentOrderId').value;
  const editPaymentId = $('paymentModal').dataset.editPaymentId;
  const paymentRows = Array.prototype.slice.call($('paymentRows').querySelectorAll('.payment-row'));
  const payments = paymentRows.map(function (row) {
    const method = row.querySelector('.pay-method').value;
    const status = row.querySelector('.pay-status').value;
    return {
      orderId: orderId,
      method: method,
      amount: Number(row.querySelector('.pay-amount').value),
      status: status,
      dateSettled: row.querySelector('.pay-date').value || ((status === 'Confirmed' || (status === 'Credited' && isInstantStraightPaymentMethod(method))) ? todayISO() : ''),
      archived: false
    };
  });

  const invalid = payments.find(function (p) { return !Number.isFinite(p.amount) || p.amount <= 0; });
  if (invalid) { toast('Enter a valid amount for every payment row, or remove the unused row.'); return; }

  const order = state.orders.find(function (o) { return String(o.id) === String(orderId); });
  if (!order) { toast('The order for this payment could not be found.'); return; }
  const existingPayment = editPaymentId && state.payments.find(function (payment) {
    return String(payment.id) === String(editPaymentId) && String(payment.orderId) === String(orderId);
  });
  if (editPaymentId && !existingPayment) {
    toast('This payment could not be found. Refresh and try again.');
    return;
  }
  const collectedAmountBefore = state.payments.filter(function (payment) {
    return String(payment.orderId) === String(orderId) && isCollectedPaymentStatus(payment.status, payment.method);
  }).reduce(function (sum, payment) { return sum + Number(payment.amount || 0); }, 0);
  const existingCollectedAmount = existingPayment && isCollectedPaymentStatus(existingPayment.status, existingPayment.method)
    ? Number(existingPayment.amount || 0)
    : 0;
  const newCollectedAmount = payments.filter(function (payment) {
    return isCollectedPaymentStatus(payment.status, payment.method);
  }).reduce(function (sum, payment) { return sum + payment.amount; }, 0);
  const collectedAmountAfter = collectedAmountBefore - existingCollectedAmount + newCollectedAmount;

  if (collectedAmountAfter > Number(order.invoiceAmount || 0) && collectedAmountAfter > collectedAmountBefore) {
    const proceed = window.confirm('The collected payments will exceed the invoice amount. Do you want to continue?');
    if (!proceed) return;
  }

  try {
    const payment = payments[0];
    const result = existingPayment
      ? await state.supabase.from('payments').update({
        method: payment.method,
        amount: payment.amount,
        status: payment.status,
        dateSettled: payment.dateSettled
      }).eq('id', editPaymentId)
      : await state.supabase.from('payments').insert(payments);
    const { error } = result;
    if (error) throw error;
    closeModal('paymentModal');
    toast(existingPayment ? 'Payment updated successfully.' : 'Payment records saved successfully.');
    await refreshData(false);
  } catch (error) {
    toast(error.message);
  }
}

function renderPaymentRecords() {
  const totalInvoice = state.orders.reduce(function (sum, order) {
    return sum + Number(order.invoiceAmount || 0);
  }, 0);
  const totalBalance = state.orders.reduce(function (sum, order) {
    return sum + getOrderBalance(order);
  }, 0);
  $('paymentTotalInvoice').textContent = money(totalInvoice);
  $('paymentTotalBalance').textContent = money(totalBalance);

  const sortButton = $('customerDateSortBtn');
  if (sortButton) {
    const direction = state.customerDateSortDirection;
    const nextDirection = direction === 'desc' ? 'asc' : 'desc';
    sortButton.textContent = direction === 'desc' ? '↓' : '↑';
    sortButton.setAttribute('aria-label', 'Order date sorted ' + direction + '. Activate to sort ' + nextDirection + '.');
    sortButton.title = 'Order date sorted ' + direction + '. Click to sort ' + nextDirection + '.';
  }

  const customers = getPaymentCustomerGroups();
  setHTML('customerPaymentList', customers.map(function (customer) {
    const balanceClass = customer.balance === 0 ? 'customer-payment-balance zero' : 'customer-payment-balance';
    const methods = Array.from(new Set(customer.orders.map(getOrderPaymentType).filter(function (method) {
      return method !== 'No payment';
    })));
    const mop = methods.length > 1 ? 'Multiple' : methods[0] || '—';
    return '<button type="button" class="customer-payment-card" data-payment-customer="' + escapeHTML(customer.key) + '">' +
      '<span class="customer-payment-date">' + escapeHTML(formatOrderDate(customer.orderDate)) + '</span>' +
      '<span class="customer-payment-mop">' + escapeHTML(mop) + '</span>' +
      '<strong class="customer-payment-name">' + escapeHTML(customer.name) + '</strong>' +
      '<strong class="' + balanceClass + '">' + money(customer.balance) + '</strong>' +
    '</button>';
  }).join(''));
  $('customerPaymentsEmpty').classList.toggle('hidden', customers.length > 0);

  if (state.selectedPaymentCustomer) {
    const selectedCustomer = customers.find(function (customer) {
      return customer.key === state.selectedPaymentCustomer;
    });
    if (selectedCustomer) {
      renderCustomerPaymentDetail(selectedCustomer);
      return;
    }
    state.selectedPaymentCustomer = null;
  }
  $('paymentOverviewStats').classList.remove('hidden');
  $('paymentCustomersDashboard').classList.remove('hidden');
  $('customerPaymentDetail').classList.add('hidden');
  if ($('view-payments').classList.contains('active')) {
    $('pageEyebrow').textContent = 'COLLECTIONS';
    $('pageTitle').textContent = 'Payments';
  }
}

function formatOrderDate(dateString) {
  if (!dateString) return '—';
  const value = String(dateString).slice(0, 10);
  const parts = value.split('-');
  if (parts.length !== 3 || parts[0].length !== 4) return String(dateString);
  return parts[1] + '-' + parts[2] + '-' + parts[0];
}

function getPaymentCustomerGroups() {
  const customers = [];
  state.orders.forEach(function (order) {
    const name = String(order.name || 'Unnamed customer').trim() || 'Unnamed customer';
    const key = name.toLocaleLowerCase();
    let customer = customers.find(function (item) { return item.key === key; });
    if (!customer) {
      customer = { key: key, name: name, orderDate: order.date || '', orders: [], invoice: 0, balance: 0 };
      customers.push(customer);
    }
    customer.orders.push(order);
    customer.invoice += Number(order.invoiceAmount || 0);
    customer.balance += getOrderBalance(order);
    if (order.date && (!customer.orderDate || String(order.date) < String(customer.orderDate))) {
      customer.orderDate = order.date;
    }
  });
  return customers.sort(function (a, b) {
    const aDate = String(a.orderDate || '');
    const bDate = String(b.orderDate || '');
    if (!aDate || !bDate) {
      if (aDate !== bDate) return aDate ? -1 : 1;
      return a.name.localeCompare(b.name);
    }
    const dateOrder = aDate.localeCompare(bDate);
    return (state.customerDateSortDirection === 'asc' ? dateOrder : -dateOrder) ||
      a.name.localeCompare(b.name);
  });
}

function renderCustomerPaymentDetail(customer) {
  const orderIds = new Set(customer.orders.map(function (order) { return String(order.id); }));
  const payments = state.payments.filter(function (payment) {
    return orderIds.has(String(payment.orderId));
  }).sort(function (a, b) {
    return String(b.dateSettled || b.createdAt || '').localeCompare(String(a.dateSettled || a.createdAt || ''));
  });

  $('paymentOverviewStats').classList.add('hidden');
  $('customerInvoiceTotal').textContent = money(customer.invoice);
  $('customerBalanceTotal').textContent = money(customer.balance);
  const customerOrders = customer.orders.slice().sort(function (a, b) {
    return String(b.date || '').localeCompare(String(a.date || ''));
  });
  setHTML('customerOrdersList', customerOrders.map(function (order) {
    const balance = getOrderBalance(order);
    const orderDate = formatOrderDate(order.date);
    const paymentType = getOrderPaymentType(order);
    return '<article class="customer-order-payment">' +
      '<div class="customer-order-payment-info">' +
        '<div class="customer-order-payment-method"><span>MOP</span><strong>' + escapeHTML(paymentType === 'No payment' ? '—' : paymentType) + '</strong></div>' +
        '<div class="customer-order-payment-date"><span>Order Date</span><strong>' + escapeHTML(orderDate) + '</strong></div>' +
      '</div>' +
      '<div class="customer-order-payment-balance"><span>Balance</span><strong class="' + (balance === 0 ? 'zero' : '') + '">' + money(balance) + '</strong></div>' +
      '<button class="card-action customer-order-pay" type="button" data-pay="' + escapeHTML(order.id) +
        '" aria-label="Make payment for order dated ' + escapeHTML(orderDate) + '">₱ Pay</button>' +
    '</article>';
  }).join(''));
  setHTML('customerPaymentRows', payments.map(function (payment) {
    const instantStraight = isInstantStraightPaymentMethod(payment.method);
    const paymentDate = payment.dateSettled || payment.createdAt;
    if (isRPPaymentMethod(payment.method)) {
      return '<tr>' +
        '<td>' + escapeHTML(formatDateDisplay(paymentDate) || '—') + '</td>' +
        '<td><strong>' + money(payment.amount) + '</strong></td>' +
        '<td>' + escapeHTML(payment.method || '—') + '</td>' +
        '<td><div class="payment-action-controls">' +
          '<button type="button" class="payment-edit-button" data-edit-payment="' + escapeHTML(payment.id) + '">Edit</button>' +
          '<button type="button" class="payment-edit-button danger" data-delete-payment="' + escapeHTML(payment.id) +
            '" aria-label="Delete payment of ' + escapeHTML(money(payment.amount)) + '">Delete</button>' +
          '<span class="payment-pill deduction">Deduction</span>' +
        '</div></td>' +
      '</tr>';
    }
    const statuses = instantStraight ? ['Pending', 'Credited'] : ['Pending', 'Confirmed', 'Credited'];
    const options = statuses.map(function (status) {
      const disabled = status === 'Credited' &&
        (!supportsCreditedAction(payment) || (!instantStraight && payment.status === 'Pending')) ? ' disabled' : '';
      return '<option value="' + status + '"' + (status === payment.status ? ' selected' : '') + disabled + '>' +
        escapeHTML(status) + '</option>';
    }).join('');
    return '<tr>' +
      '<td>' + escapeHTML(formatDateDisplay(paymentDate) || '—') + '</td>' +
      '<td><strong>' + money(payment.amount) + '</strong></td>' +
      '<td>' + escapeHTML(payment.method || '—') + '</td>' +
      '<td><div class="payment-action-controls">' +
        '<button type="button" class="payment-edit-button" data-edit-payment="' + escapeHTML(payment.id) + '">Edit</button>' +
        '<button type="button" class="payment-edit-button danger" data-delete-payment="' + escapeHTML(payment.id) +
          '" aria-label="Delete payment of ' + escapeHTML(money(payment.amount)) + '">Delete</button>' +
        '<select class="payment-status-select ' + paymentStatusClass(payment.status) +
          '" data-payment-status="' + escapeHTML(payment.id) + '" aria-label="Payment status">' + options + '</select>' +
      '</div></td>' +
    '</tr>';
  }).join(''));
  $('customerPaymentHistoryEmpty').classList.toggle('hidden', payments.length > 0);
  $('paymentCustomersDashboard').classList.add('hidden');
  $('customerPaymentDetail').classList.remove('hidden');
  if ($('view-payments').classList.contains('active')) {
    $('pageEyebrow').textContent = 'CUSTOMER DASHBOARD';
    $('pageTitle').textContent = customer.name + "'s Dashboard";
  }
}

function renderSalesReport() {
  const today = todayISO();
  const records = state.payments.slice();
  const processedToday = records.filter(function (payment) {
    return String(payment.dateSettled || '').slice(0, 10) === today;
  });
  const edcToday = records.filter(function (payment) {
    return getExpectedCreditDate(payment) === today;
  });
  const totalAmount = processedToday.reduce(function (sum, payment) {
    return sum + Number(payment.amount || 0);
  }, 0);
  const totalNetAmount = processedToday.reduce(function (sum, payment) {
    return sum + getNetPaymentAmount(payment);
  }, 0);
  const totalCredited = edcToday.filter(function (payment) {
    return payment.status === 'Credited' && !isRPPaymentMethod(payment.method);
  }).reduce(function (sum, payment) {
    return sum + getNetPaymentAmount(payment);
  }, 0);

  const chartTotal = totalAmount + totalNetAmount + totalCredited;
  const amountEnd = chartTotal ? (totalAmount / chartTotal) * 100 : 0;
  const netEnd = chartTotal ? ((totalAmount + totalNetAmount) / chartTotal) * 100 : 0;
  const chart = $('salesPieChart');
  if (chart) {
    chart.style.setProperty('--sales-amount', amountEnd.toFixed(2) + '%');
    chart.style.setProperty('--sales-net', netEnd.toFixed(2) + '%');
  }

  setHTML('salesReportDate', 'For ' + formatDateDisplay(today));
  setHTML('salesPieLegend',
    '<div class="legend-amount"><i></i><span>Total Amount · ' + money(totalAmount) + '</span></div>' +
    '<div class="legend-net"><i></i><span>Total Net Amount · ' + money(totalNetAmount) + '</span></div>' +
    '<div class="legend-credited"><i></i><span>Total Credited · ' + money(totalCredited) + '</span></div>'
  );
  setHTML('salesReportSummary',
    '<div class="sales-report-stat"><span>Total Amount Today</span><strong>' + money(totalAmount) + '</strong></div>' +
    '<div class="sales-report-stat"><span>Total Net Amount Today</span><strong>' + money(totalNetAmount) + '</strong></div>' +
    '<div class="sales-report-stat"><span>Total Credited Today</span><strong>' + money(totalCredited) + '</strong></div>'
  );

  const rows = edcToday.sort(function (a, b) {
    return String(a.dateSettled || '').localeCompare(String(b.dateSettled || ''));
  }).map(function (payment) {
    const order = state.orders.find(function (item) { return String(item.id) === String(payment.orderId); });
    return '<tr>' +
      '<td>' + escapeHTML(order ? order.name : 'Archived order') + '</td>' +
      '<td>' + escapeHTML(payment.method || '—') + '</td>' +
      '<td><strong>' + money(payment.amount) + '</strong></td>' +
      '<td><strong>' + money(getNetPaymentAmount(payment)) + '</strong></td>' +
      '<td>' + escapeHTML(formatDateDisplay(payment.dateSettled) || '—') + '</td>' +
      '<td>' + escapeHTML(formatDateDisplay(getExpectedCreditDate(payment)) || '—') + '</td>' +
      '<td><span class="payment-pill ' + (isRPPaymentMethod(payment.method) ? 'deduction' : paymentStatusClass(payment.status)) + '">' +
        escapeHTML(isRPPaymentMethod(payment.method) ? 'Deduction' : (payment.status || 'Pending')) + '</span></td>' +
      '</tr>';
  }).join('');
  setHTML('salesReportRows', rows);
  const empty = $('salesReportEmpty');
  if (empty) empty.classList.toggle('hidden', edcToday.length > 0);
}

// NEW: Update payment status
async function updatePaymentStatus(paymentId, newStatus) {
  try {
    const updates = { status: newStatus };
    const payment = state.payments.find(function (item) { return String(item.id) === String(paymentId); });
    if (payment && isRPPaymentMethod(payment.method)) {
      return;
    }
    const instantStraight = payment && isInstantStraightPaymentMethod(payment.method);
    if (newStatus === 'Credited' && (!payment || !supportsCreditedAction(payment) || (!instantStraight && payment.status !== 'Confirmed'))) {
      toast('Confirm the payment before marking it as Credited.');
      return;
    }
    // Confirming a payment starts its processing date. Instant straight
    // payments may go directly from Pending to Credited, so assign the same
    // processing date in that case. Credited after Confirmed keeps its date.
    if (newStatus === 'Confirmed' || (newStatus === 'Credited' && instantStraight && !payment.dateSettled)) {
      updates.dateSettled = todayISO();
    } else if (newStatus === 'Pending') {
      updates.dateSettled = '';
    }

    const { error } = await state.supabase.from('payments').update(updates).eq('id', paymentId);
    if (error) throw error;
    
    toast('Payment marked as ' + newStatus + '.');
    await refreshData(false);
  } catch (error) {
    toast(error.message);
  }
}

// -----------------------------------------------------------------------------
// PSGC address dropdowns
// -----------------------------------------------------------------------------
async function fetchPSGC(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('The Philippine address list is unavailable.');
  return response.json();
}

async function loadProvinces(selectedOrder) {
  selectedOrder = selectedOrder || {};
  const provinceSelect = $('province');
  if (!provinceSelect) return;
  provinceSelect.innerHTML = '<option value="">Loading provinces...</option>';

  try {
    const provinces = await fetchPSGC('https://psgc.gitlab.io/api/provinces/');
    state.psgc.provinces = provinces.slice().sort(function (a, b) { return a.name.localeCompare(b.name); });
    provinceSelect.innerHTML = '<option value="">Select province</option>' + state.psgc.provinces.map(function (province) {
      return '<option value="' + escapeHTML(province.code) + '">' + escapeHTML(province.name) + '</option>';
    }).join('');

    if (selectedOrder.provinceCode) {
      provinceSelect.value = selectedOrder.provinceCode;
      await loadCities(selectedOrder.cityCode, selectedOrder.barangayCode);
    }
  } catch (error) {
    provinceSelect.innerHTML = '<option value="">Address list unavailable</option>';
    toast('Could not load the address list. Check your internet connection.');
  }
}

async function loadCities(selectedCityCode, selectedBarangayCode) {
  selectedCityCode = selectedCityCode || '';
  selectedBarangayCode = selectedBarangayCode || '';
  const provinceCode = $('province').value;
  if (!provinceCode) return;

  const citySelect = $('city');
  const barangaySelect = $('barangay');
  if (!citySelect || !barangaySelect) return;
  citySelect.disabled = true;
  barangaySelect.disabled = true;
  citySelect.innerHTML = '<option value="">Loading cities / municipalities...</option>';
  barangaySelect.innerHTML = '<option value="">Select barangay</option>';

  try {
    const cities = await fetchPSGC('https://psgc.gitlab.io/api/provinces/' + provinceCode + '/cities-municipalities/');
    cities.sort(function (a, b) { return a.name.localeCompare(b.name); });
    citySelect.innerHTML = '<option value="">Select city / municipality</option>' + cities.map(function (city) {
      return '<option value="' + escapeHTML(city.code) + '">' + escapeHTML(city.name) + '</option>';
    }).join('');
    citySelect.disabled = false;

    if (selectedCityCode) { citySelect.value = selectedCityCode; await loadBarangays(selectedBarangayCode); }
  } catch (error) {
    citySelect.innerHTML = '<option value="">Unable to load cities</option>';
    toast('Could not load cities or municipalities.');
  }
}

async function loadBarangays(selectedBarangayCode) {
  selectedBarangayCode = selectedBarangayCode || '';
  const cityCode = $('city').value;
  if (!cityCode) return;

  const barangaySelect = $('barangay');
  if (!barangaySelect) return;
  barangaySelect.disabled = true;
  barangaySelect.innerHTML = '<option value="">Loading barangays...</option>';

  try {
    const barangays = await fetchPSGC('https://psgc.gitlab.io/api/cities-municipalities/' + cityCode + '/barangays/');
    barangays.sort(function (a, b) { return a.name.localeCompare(b.name); });
    barangaySelect.innerHTML = '<option value="">Select barangay</option>' + barangays.map(function (barangay) {
      return '<option value="' + escapeHTML(barangay.code) + '">' + escapeHTML(barangay.name) + '</option>';
    }).join('');
    barangaySelect.disabled = false;
    if (selectedBarangayCode) barangaySelect.value = selectedBarangayCode;
  } catch (error) {
    barangaySelect.innerHTML = '<option value="">Unable to load barangays</option>';
    toast('Could not load barangays.');
  }
}

function renderAdminOrders() {
  if (!$('adminOrdersBody')) return;
  const now = new Date();
  const today = todayISO();
  const monthStart = today.slice(0, 7) + '-01';
  const weekStartDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const day = (weekStartDate.getDay() + 6) % 7;
  weekStartDate.setDate(weekStartDate.getDate() - day);
  const weekStart = weekStartDate.getFullYear() + '-' +
    String(weekStartDate.getMonth() + 1).padStart(2, '0') + '-' +
    String(weekStartDate.getDate()).padStart(2, '0');

  const filtered = state.orders.filter(function (order) {
    if (order.archived) return false;
    const date = String(order.fulfillmentDate || '').slice(0, 10);
    const periodMatch = state.adminPeriod === 'today' ? date === today :
      state.adminPeriod === 'month' ? date >= monthStart && date <= today :
      state.adminPeriod === 'week' ? date >= weekStart && date <= today : true;
    const typeMatch = state.adminOrderType === 'all' || order.orderType === state.adminOrderType;
    return periodMatch && typeMatch;
  }).sort(function (a, b) {
    const comparison = String(a.date || '').localeCompare(String(b.date || ''));
    return state.adminDateSortDirection === 'asc' ? comparison : -comparison;
  });

  $('adminOrdersBody').innerHTML = filtered.map(function (order) {
    const address = [order.barangay, order.city, order.province, order.landmark]
      .filter(Boolean).join(', ') || 'Address not provided';
    const balance = getOrderBalance(order);
    const orderTypeLabel = order.orderType === 'Pickup' ? 'Pick up' : (order.orderType || '—');
    return '<tr>' +
      '<td class="admin-date-cell admin-order-date" data-label="OD">' + escapeHTML(formatDateDisplay(order.date) || '—') + '</td>' +
      '<td class="admin-customer admin-card-name" data-label="CUSTOMER"><button type="button" class="admin-customer-link" data-payment-customer="' +
        escapeHTML(String(order.name || 'Unnamed customer').trim().toLocaleLowerCase()) + '">' +
        escapeHTML(order.name || 'Unnamed customer') + '</button></td>' +
      '<td class="admin-address admin-card-address" data-label="ADDRESS">' + escapeHTML(address) + '</td>' +
      '<td class="admin-order-type admin-card-type" data-label="ORDER TYPE">' + escapeHTML(orderTypeLabel) + '</td>' +
      '<td class="admin-date-cell admin-fulfillment-date admin-card-fulfillment-date" data-label="FD">' +
        escapeHTML(formatDateDisplay(order.fulfillmentDate) || '—') + '</td>' +
      '<td class="admin-balance admin-card-balance ' + (balance === 0 ? 'zero' : '') +
        '" data-label="BALANCE">' + money(balance) + '</td>' +
      '</tr>';
  }).join('');
  $('adminOrdersEmpty').classList.toggle('hidden', filtered.length > 0);
  $('adminOrderCount').textContent = filtered.length + ' order' + (filtered.length === 1 ? '' : 's');
  $('adminSortArrow').textContent = state.adminDateSortDirection === 'asc' ? '↑' : '↓';
  $('adminDateSortBtn').setAttribute('aria-label',
    'Order date sorted ' + (state.adminDateSortDirection === 'asc' ? 'ascending' : 'descending') + '. Activate to reverse.');
}

// -----------------------------------------------------------------------------
// Event binding and startup
// -----------------------------------------------------------------------------
function openCreateOrder() {
  try { resetOrderForm(); } catch (error) { console.error(error); }
  openModal('orderModal');
  loadProvinces();
}

function bindEvents() {
  document.querySelectorAll('.nav-link').forEach(function (button) { button.addEventListener('click', function () { navigate(button.dataset.view); }); });
  document.querySelectorAll('[data-go]').forEach(function (button) { button.addEventListener('click', function () { navigate(button.dataset.go); }); });
  $('newOrderBtn').addEventListener('click', openCreateOrder);
  function refreshWhenAppResumes() {
    if (!state.appReady || document.hidden) return;
    const now = Date.now();
    if (now - state.lastLifecycleRefreshAt < 2000) return;
    state.lastLifecycleRefreshAt = now;
    refreshData(false, true);
  }
  document.addEventListener('visibilitychange', refreshWhenAppResumes);
  window.addEventListener('pageshow', refreshWhenAppResumes);
  window.addEventListener('focus', refreshWhenAppResumes);
  window.addEventListener('online', refreshWhenAppResumes);
  document.addEventListener('click', function (event) {
    const control = event.target.closest('button, a, [role="button"]');
    if (control && !control.disabled && control.getAttribute('aria-disabled') !== 'true') playClickSound();
  });
  $('allowOrderNotificationsBtn').addEventListener('click', requestOrderNotificationPermission);
  $('dismissNotificationSetupBtn').addEventListener('click', function () {
    window.localStorage.setItem('computerBossNotificationOnboarding', 'dismissed');
    closeModal('notificationSetupModal');
  });
  document.addEventListener('pointerdown', unlockNotificationSound, { once: true });
  document.addEventListener('keydown', unlockNotificationSound, { once: true });
  
  $('adminDashboardBtn').addEventListener('click', function () {
    renderAdminOrders();
    navigate('admin');
  });
  $('adminMainDashboardBtn').addEventListener('click', function () { navigate('dashboard'); });
  $('adminOrderTypeFilter').addEventListener('change', function () {
    state.adminOrderType = this.value;
    renderAdminOrders();
  });
  $('adminDateSortBtn').addEventListener('click', function () {
    state.adminDateSortDirection = state.adminDateSortDirection === 'desc' ? 'asc' : 'desc';
    renderAdminOrders();
  });
  document.querySelectorAll('[data-admin-period]').forEach(function (button) {
    button.addEventListener('click', function () {
      state.adminPeriod = this.dataset.adminPeriod;
      document.querySelectorAll('[data-admin-period]').forEach(function (item) {
        item.classList.toggle('active', item === button);
      });
      renderAdminOrders();
    });
  });

  $('addItemBtn').addEventListener('click', function () { addItemRow(); });

  $('orderType').addEventListener('change', updateHandlerOptions);
  $('handler').addEventListener('change', updateHandlerOtherVisibility);
  $('seller').addEventListener('change', updateSellerOtherVisibility);
  $('invoiceAmount').addEventListener('input', updateOrderStatusOptions);
  $('downpayment').addEventListener('input', updateOrderStatusOptions);
  $('orderStatus').addEventListener('change', updateOrderStatusOptions);

  $('province').addEventListener('change', function () { $('city').value = ''; $('barangay').value = ''; $('barangay').disabled = true; loadCities(); });
  $('city').addEventListener('change', function () { $('barangay').value = ''; loadBarangays(); });

  $('orderForm').addEventListener('submit', function (event) {
    event.preventDefault();
    // New orders start as Ongoing, but edits must keep the status selected in the form.
    const isEditing = Boolean($('editOrderId').value);
    saveOrder(isEditing ? undefined : 'Ongoing');
  });
  $('saveDraftBtn').addEventListener('click', function () { saveOrder('Draft'); });
  $('paymentForm').addEventListener('pointerdown', function (event) {
    if (event.target.matches('input, select, textarea')) event.stopPropagation();
  });
  $('paymentForm').addEventListener('click', function (event) {
    if (event.target.matches('input, select, textarea')) event.stopPropagation();
  });

  $('orderSearch').addEventListener('input', renderOrders);
  $('orderStatusFilter').addEventListener('change', renderOrders);
  $('orderSellerFilter').addEventListener('change', renderOrders);

  document.querySelectorAll('.modal-backdrop').forEach(function (backdrop) { backdrop.addEventListener('click', function (event) { if (event.target === backdrop) closeModal(backdrop.id); }); });

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') {
      const openBackdrop = document.querySelector('.modal-backdrop.open');
      if (openBackdrop) closeModal(openBackdrop.id);
    }
  });

  document.addEventListener('submit', function (event) {
    if (event.target.id === 'paymentForm') savePayments(event);
  });

  document.addEventListener('change', function (event) {
    const statusSelect = event.target.closest('[data-payment-status]');
    if (!statusSelect) return;
    updatePaymentStatus(statusSelect.dataset.paymentStatus, statusSelect.value);
  });

  document.addEventListener('click', function (event) {
    const savePaymentsButton = event.target.closest('#savePaymentsBtn');
    const addPaymentButton = event.target.closest('#addPaymentRowBtn');
    const methodTrigger = event.target.closest('[data-pay-method-trigger]');
    const methodOption = event.target.closest('[data-pay-method-option]');
    const closeButton = event.target.closest('[data-close]');
    const payButton = event.target.closest('[data-pay]');
    const editButton = event.target.closest('[data-edit]');
    const deleteButton = event.target.closest('[data-delete]');
    const cardMenuButton = event.target.closest('[data-card-menu]');
    const statusMenuButton = event.target.closest('[data-status-menu]');
    const statusOption = event.target.closest('[data-update-status]');
    const confirmBtn = event.target.closest('[data-confirm-payment]');
    const revertBtn = event.target.closest('[data-revert-payment]');
    const creditedBtn = event.target.closest('[data-credited-payment]');
    const revertCreditedBtn = event.target.closest('[data-revert-credited-payment]');
    const editPaymentButton = event.target.closest('[data-edit-payment]');
    const deletePaymentButton = event.target.closest('[data-delete-payment]');
    const openCustomerPaymentsButton = event.target.closest('[data-open-customer-payments]');
    const customerPaymentButton = event.target.closest('[data-payment-customer]');
    const paymentDashboardBack = event.target.closest('#paymentDashboardBack');
    const paymentMainDashboard = event.target.closest('#paymentMainDashboard');
    const customerDateSortButton = event.target.closest('#customerDateSortBtn');

    const paymentTypeButton = event.target.closest('[data-payment-type]');
    if (!event.target.closest('.card-menu-wrap') && !event.target.closest('.card-status-control')) {
      document.querySelectorAll('.card-actions-menu:not([hidden]), .card-status-menu:not([hidden])').forEach(function (menu) {
        menu.hidden = true;
        const trigger = menu.parentElement.querySelector('[data-card-menu], [data-status-menu]');
        if (trigger) trigger.setAttribute('aria-expanded', 'false');
      });
    }
    if (savePaymentsButton) {
      event.preventDefault();
      savePayments(event);
      return;
    }
    if (addPaymentButton) {
      event.preventDefault();
      addPaymentRowPreservingValues();
      return;
    }
    document.querySelectorAll('.pay-method-menu:not([hidden])').forEach(function (menu) {
      if (!event.target.closest('.pay-method-control') && !event.target.closest('.pay-method-menu')) {
        closePayMethodMenu(menu);
      }
    });
    if (closeButton) {
      closeModal(closeButton.dataset.close);
      return;
    }
    if (editPaymentButton) {
      openEditPayment(editPaymentButton.dataset.editPayment);
      return;
    }
    if (deletePaymentButton) {
      deletePayment(deletePaymentButton.dataset.deletePayment);
      return;
    }
    if (openCustomerPaymentsButton) {
      const menu = openCustomerPaymentsButton.closest('.card-actions-menu');
      if (menu) menu.hidden = true;
      const trigger = menu && menu.parentElement.querySelector('[data-card-menu]');
      if (trigger) trigger.setAttribute('aria-expanded', 'false');
      openCustomerPaymentsForOrder(openCustomerPaymentsButton.dataset.openCustomerPayments);
      return;
    }
    if (customerDateSortButton) {
      state.customerDateSortDirection = state.customerDateSortDirection === 'desc' ? 'asc' : 'desc';
      renderPaymentRecords();
      return;
    }
    if (customerPaymentButton) {
      openCustomerDashboard(customerPaymentButton.dataset.paymentCustomer);
      return;
    }
    if (paymentMainDashboard) {
      returnToMainDashboard();
      return;
    }
    if (paymentDashboardBack) {
      state.selectedPaymentCustomer = null;
      state.selectedPaymentOrderId = null;
      $('paymentOverviewStats').classList.remove('hidden');
      $('customerPaymentDetail').classList.add('hidden');
      $('paymentCustomersDashboard').classList.remove('hidden');
      $('pageEyebrow').textContent = 'COLLECTIONS';
      $('pageTitle').textContent = 'Payments';
      return;
    }
    if (methodTrigger) {
      const menu = methodTrigger.parentElement.querySelector('.pay-method-menu');
      const isOpen = !menu.hidden;
      if (isOpen) {
        closePayMethodMenu(menu);
      } else {
        openPayMethodMenu(menu, methodTrigger);
      }
      return;
    }
    if (methodOption) {
      const menu = methodOption.closest('.pay-method-menu');
      const control = menu && menu._payMethodControl
        ? menu._payMethodControl
        : methodOption.closest('.pay-method-control');
      const trigger = control.querySelector('.pay-method-trigger');
      const input = control.querySelector('.pay-method');
      input.value = methodOption.dataset.payMethodOption;
      trigger.textContent = methodOption.dataset.payMethodOption;
      refreshPaymentFormStatus(control.closest('.payment-row'));
      closePayMethodMenu(menu);
      return;
    }
    if (cardMenuButton) {
      const menu = document.querySelector('[data-card-actions-menu="' + cardMenuButton.dataset.cardMenu + '"]');
      const isOpen = menu && !menu.hidden;
      document.querySelectorAll('.card-actions-menu:not([hidden])').forEach(function (openMenu) {
        openMenu.hidden = true;
        const trigger = openMenu.parentElement.querySelector('[data-card-menu]');
        if (trigger) trigger.setAttribute('aria-expanded', 'false');
      });
      if (menu) {
        menu.hidden = isOpen;
        cardMenuButton.setAttribute('aria-expanded', String(!isOpen));
      }
      return;
    }
    if (statusMenuButton) {
      const menu = document.querySelector('[data-card-status-menu="' + statusMenuButton.dataset.statusMenu + '"]');
      const isOpen = menu && !menu.hidden;
      document.querySelectorAll('.card-status-menu:not([hidden])').forEach(function (openMenu) {
        openMenu.hidden = true;
        const trigger = openMenu.parentElement.querySelector('[data-status-menu]');
        if (trigger) trigger.setAttribute('aria-expanded', 'false');
      });
      if (menu) {
        menu.hidden = isOpen;
        statusMenuButton.setAttribute('aria-expanded', String(!isOpen));
      }
      return;
    }
    if (statusOption) {
      const menu = statusOption.closest('.card-status-menu');
      if (menu) menu.hidden = true;
      const trigger = menu && menu.parentElement.querySelector('[data-status-menu]');
      if (trigger) trigger.setAttribute('aria-expanded', 'false');
      updateOrderStatus(statusOption.dataset.updateStatus, statusOption.dataset.status);
      return;
    }
    if (payButton) openPaymentTypeChooser(payButton.dataset.pay);
    if (paymentTypeButton) {
      const orderId = $('paymentTypeModal').dataset.orderId;
      closeModal('paymentTypeModal');
      openPayment(orderId, paymentTypeButton.dataset.paymentType);
    }
    if (editButton) editOrder(editButton.dataset.edit);
    if (deleteButton) deleteOrder(deleteButton.dataset.delete);
    if (confirmBtn) updatePaymentStatus(confirmBtn.dataset.confirmPayment, 'Confirmed');
    if (revertBtn) updatePaymentStatus(revertBtn.dataset.revertPayment, 'Pending');
    if (creditedBtn) updatePaymentStatus(creditedBtn.dataset.creditedPayment, 'Credited');
    if (revertCreditedBtn) updatePaymentStatus(revertCreditedBtn.dataset.revertCreditedPayment, 'Confirmed');
  });
}

async function initializeApp() {
  const dateLabel = $('todayLabel');
  if (dateLabel) dateLabel.textContent = new Date().toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  if ($('orderDate')) $('orderDate').value = todayISO();

  bindEvents();
  if (loadCachedAppData()) {
    renderEverything();
    renderAdminOrders();
    setConnected(false, 'Offline data');
  }
  // Keep the interface interactive even when the external database library is offline.
  try {
    if (window.supabase && typeof window.supabase.createClient === 'function') {
      state.supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
    }
  } catch (error) {
    console.error('Could not initialize the database client:', error);
  }
  if (!state.supabase) {
    setConnected(false, state.orders.length ? 'Offline data' : 'Backend unavailable');
  }
  if ('Notification' in window && Notification.permission === 'granted' &&
      !getAndroidLocalNotifications() && window.isSecureContext) {
    try {
      await setupWebPushSubscription();
    } catch (error) {
      console.warn('Could not restore Web Push subscription:', error);
    }
  }
  setupOrderRealtimeNotifications();
  setupOrderNotificationPolling();
  const refreshed = await refreshData(false, true);
  state.appReady = true;
  if (refreshed) showNotificationOnboarding();
}

document.addEventListener('DOMContentLoaded', initializeApp);
