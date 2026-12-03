'use strict';

const $ = (id) => document.getElementById(id);

// Hardcoded Supabase Credentials
const SUPABASE_URL = 'https://doqerudtbguyozcncgrr.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_Y8YOe4LGU4bJ30HMdHQIFw_6dhfX191';

const state = {
  orders: [],
  payments: [],
  psgc: { provinces: [] },
  supabase: null,
  adminSession: null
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
  'Skyro', 'Salmon', 'BDO CC Installment', 'JNT COD', 'Cheque',
];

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

function getAndroidLocalNotifications() {
  const capacitor = window.Capacitor;
  if (!capacitor || capacitor.getPlatform() !== 'android' || typeof capacitor.registerPlugin !== 'function') return null;
  if (!getAndroidLocalNotifications.plugin) {
    getAndroidLocalNotifications.plugin = capacitor.registerPlugin('LocalNotifications');
  }
  return getAndroidLocalNotifications.plugin;
}

async function ensureAndroidNotificationPermission(plugin) {
  let permission = await plugin.checkPermissions();
  if (permission.display !== 'granted') permission = await plugin.requestPermissions();
  return permission.display === 'granted';
}

async function updateDailyActiveOrderReminder() {
  const plugin = getAndroidLocalNotifications();
  if (!plugin || !state.supabase) return;

  try {
    if (!await ensureAndroidNotificationPermission(plugin)) return;
    await plugin.createChannel({ id: 'order-reminders', name: 'Order reminders', importance: 4 });

    const activeCount = state.orders.filter(
      (order) => ['Draft', 'Cancelled', 'Completed'].indexOf(order.status) === -1
    ).length;
    const nextReminder = new Date();
    nextReminder.setHours(9, 0, 0, 0);
    if (nextReminder <= new Date()) nextReminder.setDate(nextReminder.getDate() + 1);

    const pending = await plugin.getPending();
    if ((pending.notifications || []).some((notification) => notification.id === 9001)) {
      await plugin.cancel({ notifications: [{ id: 9001 }] });
    }
    await plugin.schedule({ notifications: [{
      id: 9001,
      title: 'Daily order reminder',
      body: 'Hello Boss naa tay (' + activeCount + ' active Orders). Padouble check nlng sa app para ma prepare.',
      channelId: 'order-reminders',
      schedule: { at: nextReminder, repeats: true, allowWhileIdle: true },
      isExactNotification: false
    }] });
  } catch (error) {
    console.warn('Could not schedule the daily order reminder:', error);
  }
}

async function notifyNewOrder(order) {
  const plugin = getAndroidLocalNotifications();
  if (!plugin) return;

  try {
    if (!await ensureAndroidNotificationPermission(plugin)) return;
    await plugin.createChannel({ id: 'order-reminders', name: 'Order reminders', importance: 4 });
    const items = getOrderItems(order);
    const itemNames = items.map((item) => item.name || 'Item').join(', ');
    const quantity = items.reduce((sum, item) => sum + Number(item.qty || 0), 0);
    const body = 'Hello Boss Naa tay Order ' + itemNames + ' ' + quantity +
      '-kabuok, Need i prepare bag o mag (' + (order.date || todayISO()) + ')?';
    await plugin.schedule({ notifications: [{
      id: Date.now() % 2147483647,
      title: 'New order',
      body: body,
      channelId: 'order-reminders',
      schedule: { at: new Date(Date.now() + 1000), allowWhileIdle: true },
      isExactNotification: false
    }] });
  } catch (error) {
    console.warn('Could not show the new order notification:', error);
  }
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
    .filter((p) => String(p.orderId) === String(orderId) && p.status === 'Confirmed')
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

// -----------------------------------------------------------------------------
// Backend Communication (Supabase)
// -----------------------------------------------------------------------------

async function refreshData(showMessage) {
  if (showMessage === undefined) showMessage = true;
  if (!state.supabase) {
    setConnected(false, 'Backend unavailable');
    if (showMessage) toast('The database client is unavailable. Check your internet connection and reload.');
    return false;
  }

  try {
    const { data: orders, error: ordersErr } = await state.supabase
      .from('orders').select('*').eq('archived', false).order('updatedAt', { ascending: false });
      
    if (ordersErr) throw ordersErr;

    const { data: payments, error: paymentsErr } = await state.supabase
      .from('payments').select('*').eq('archived', false).order('createdAt', { ascending: false });
      
    if (paymentsErr) throw paymentsErr;

    state.orders = orders || [];
    state.payments = payments || [];
    
    setConnected(true, 'Connected');
    renderEverything();
    updateDailyActiveOrderReminder();
    return true;
  } catch (error) {
    setConnected(false, 'Connection error');
    if (showMessage) toast(error.message);
    return false;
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
    .filter((p) => p.status === 'Confirmed')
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
  const address = [order.barangay, order.city, order.province, order.landmark]
    .filter(Boolean).join(', ') || 'Address not provided';
  const contacts = [order.contact1, order.contact2].filter(Boolean).map(escapeHTML).join(' / ');
  const handlerText = order.handler ? ' · ' + escapeHTML(order.handler) : '';

  return '' +
    '<article class="order-card">' +
      '<div class="card-top">' +
        '<span class="status-pill ' + getStatusClass(order.status) + '">' + escapeHTML(order.status || 'Ongoing') + '</span>' +
        '<span class="card-date">' + escapeHTML(order.date || '') + '</span>' +
      '</div>' +
      '<div class="customer-name">' + escapeHTML(order.name || 'Unnamed customer') + '</div>' +
      '<p class="card-contact">' + (contacts || 'No contact number') + '</p>' +
      '<p class="card-address">' + escapeHTML(address) + '</p>' +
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
        '<button class="card-action" type="button" data-edit="' + escapeHTML(order.id) + '">✎ Edit</button>' +
        '<button class="card-action" type="button" data-delete="' + escapeHTML(order.id) + '">⌫ Delete</button>' +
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
  document.querySelectorAll('.view').forEach(function (v) { v.classList.toggle('active', v.id === 'view-' + viewName); });
  document.querySelectorAll('.nav-link').forEach(function (b) { b.classList.toggle('active', b.dataset.view === viewName); });

  const titles = { dashboard: ['OVERVIEW', 'Dashboard'], payments: ['COLLECTIONS', 'Payments'] };
  const t = titles[viewName] || titles.dashboard;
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
  $('downpayment').value = '0';
  $('downpayment').disabled = false;
  $('downpaymentMethod').value = 'Cash';
  $('downpaymentMethod').disabled = false;
  $('orderStatus').value = 'Ongoing';
  $('itemsContainer').innerHTML = '';
  addItemRow();
  $('city').disabled = true;
  $('barangay').disabled = true;
  $('city').innerHTML = '<option value="">Select city / municipality</option>';
  $('barangay').innerHTML = '<option value="">Select barangay</option>';
  $('handlerWrap').classList.add('hidden');
  $('handlerOtherWrap').classList.add('hidden');
  $('sellerOtherWrap').classList.add('hidden');
  $('orderModalTitle').textContent = 'Create New Order';
}

function addItemRow(item) {
  item = item || {};
  const row = document.createElement('div');
  row.className = 'item-row';
  const isCustom = item.name && ITEM_OPTIONS.indexOf(item.name) === -1;
  const selectValue = isCustom ? ITEM_OTHER_VALUE : (item.name || '');

  let optionHTML = '<option value="">Select item</option>';
  ITEM_OPTIONS.forEach(function (opt) { optionHTML += '<option value="' + escapeHTML(opt) + '">' + escapeHTML(opt) + '</option>'; });
  optionHTML += '<option value="' + ITEM_OTHER_VALUE + '">Other (custom item)</option>';

  row.innerHTML =
    '<label class="item-name-wrap">Item<select class="item-name" required>' + optionHTML + '</select></label>' +
    '<label class="item-qty-wrap">Qty<input class="item-qty" type="number" min="1" step="1" required value="' + escapeHTML(item.qty || 1) + '"></label>' +
    '<label class="item-details-wrap">Details <em>Optional</em><input class="item-details" type="text" placeholder="Variant / spec" value="' + escapeHTML(item.details || '') + '"></label>' +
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
      return { name: name, qty: Number(row.querySelector('.item-qty').value), details: row.querySelector('.item-details').value.trim() };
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

function collectOrder(statusOverride) {
  const sellerChoice = $('seller').value;
  const seller = sellerChoice === 'Others' ? $('sellerOther').value.trim() : sellerChoice;
  const handlerChoice = $('handler').value;
  const handler = handlerChoice === 'Others' ? $('handlerOther').value.trim() : handlerChoice;

  return {
    id: $('editOrderId').value || undefined,
    date: $('orderDate').value,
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
    status: statusOverride || $('orderStatus').value,
    invoiceAmount: Number($('invoiceAmount').value || 0),
    downpayment: Number($('downpayment').value || 0),
    updatedAt: new Date().toISOString(),
  };
}

function validateOrder(order, isDraft) {
  if (!isDraft && !$('orderForm').reportValidity()) return false;
  if (!order.name || !order.contact1) { toast('Customer name and Contact Number 1 are required.'); return false; }
  if (!order.items.length) { toast('Please add at least one item.'); return false; }
  if (!order.seller) { toast('Please select or enter the seller name.'); return false; }
  if (order.orderType !== 'Pickup' && !order.handler) { toast('Please select or enter the rider or courier.'); return false; }
  if (order.invoiceAmount < 0 || order.downpayment < 0) { toast('Invoice and downpayment cannot be negative.'); return false; }
  if (order.downpayment > order.invoiceAmount) { return window.confirm('The downpayment is greater than the invoice amount. Continue?'); }
  return true;
}

async function saveOrder(status) {
  const isDraft = status === 'Draft';
  const order = collectOrder(status);
  const isNewOrder = !order.id;
  if (!validateOrder(order, isDraft)) return;

  try {
    if (order.id) {
      const { error } = await state.supabase.from('orders').update(order).eq('id', order.id);
      if (error) throw error;
    } else {
      delete order.id;
      const { data, error } = await state.supabase.from('orders').insert([order]).select();
      if (error) throw error;
      
      const newOrderId = data[0].id;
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
    if (isNewOrder && !isDraft) notifyNewOrder(order);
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
    return String(payment.orderId) === String(order.id) && payment.status === 'Confirmed' && Number(payment.amount) === Number(order.downpayment);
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
  $('orderStatus').value = order.status || 'Ongoing';

  if (STANDARD_SELLERS.indexOf(order.seller) !== -1) { $('seller').value = order.seller; } 
  else { $('seller').value = 'Others'; $('sellerOther').value = order.seller || ''; }
  updateSellerOtherVisibility();

  const items = getOrderItems(order);
  $('itemsContainer').innerHTML = '';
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
    $('paymentHistory').innerHTML = '<p class="field-hint">No payments recorded yet.</p>';
    return;
  }

  $('paymentHistory').innerHTML = history.sort(function (a, b) { return String(a.createdAt || '').localeCompare(String(b.createdAt || '')); })
    .map(function (payment) {
      return '<div class="history-row">' +
        '<div><strong>' + escapeHTML(payment.method || 'Payment') + '</strong><br>' +
        '<span>' + escapeHTML(payment.dateSettled || 'Not settled') + ' · ' + escapeHTML(payment.status || 'Pending') + '</span></div>' +
        '<strong>' + money(payment.amount) + '</strong>' +
        '</div>';
    }).join('');
}

function openPayment(orderId) {
  const order = state.orders.find(function (item) { return String(item.id) === String(orderId); });
  if (!order) return;

  $('paymentOrderId').value = order.id;
  $('paymentCustomer').textContent = order.name || 'Customer';
  renderPaymentSummary(order);
  renderPaymentHistory(order.id);
  $('paymentRows').innerHTML = '';
  addPaymentRow();
  openModal('paymentModal');
}

function addPaymentRow() {
  const row = document.createElement('div');
  row.className = 'payment-row';
  let methodOptions = '';
  PAYMENT_METHODS.forEach(function (m) { methodOptions += '<option value="' + escapeHTML(m) + '">' + escapeHTML(m) + '</option>'; });

  row.innerHTML =
    '<label class="pay-method-wrap">Payment Method<select class="pay-method">' + methodOptions + '</select></label>' +
    '<label class="pay-amount-wrap">Amount<input class="pay-amount" type="number" min="0.01" step="0.01" required placeholder="0.00"></label>' +
    '<label class="pay-status-wrap">Status<select class="pay-status"><option value="Pending">Pending</option><option value="Confirmed">Confirmed</option></select></label>' +
    '<label class="pay-date-wrap">Date Settled<input class="pay-date" type="date" value=""></label>' +
    '<button class="remove-row" type="button" aria-label="Remove payment">×</button>';

  const statusSelect = row.querySelector('.pay-status');
  const dateInput = row.querySelector('.pay-date');

  statusSelect.addEventListener('change', function () {
    if (statusSelect.value === 'Confirmed' && !dateInput.value) dateInput.value = todayISO();
  });

  row.querySelector('.remove-row').addEventListener('click', function () {
    if ($('paymentRows').children.length > 1) { row.remove(); } 
    else { toast('At least one payment row is required.'); }
  });

  $('paymentRows').appendChild(row);
}

async function savePayments(event) {
  event.preventDefault();
  const orderId = $('paymentOrderId').value;
  const paymentRows = Array.prototype.slice.call($('paymentRows').querySelectorAll('.payment-row'));
  const payments = paymentRows.map(function (row) {
    return {
      orderId: orderId,
      method: row.querySelector('.pay-method').value,
      amount: Number(row.querySelector('.pay-amount').value),
      status: row.querySelector('.pay-status').value,
      dateSettled: row.querySelector('.pay-date').value,
      archived: false
    };
  });

  const invalid = payments.find(function (p) { return !Number.isFinite(p.amount) || p.amount <= 0; });
  if (invalid) { toast('Enter a valid amount for every payment row, or remove the unused row.'); return; }

  const order = state.orders.find(function (o) { return String(o.id) === String(orderId); });
  const remainingBalance = getOrderBalance(order);
  const newConfirmedAmount = payments.filter(function (p) { return p.status === 'Confirmed'; }).reduce(function (sum, p) { return sum + p.amount; }, 0);

  if (newConfirmedAmount > remainingBalance) {
    const proceed = window.confirm('The confirmed payments exceed the remaining balance. Do you want to record this overpayment?');
    if (!proceed) return;
  }

  try {
    const { error } = await state.supabase.from('payments').insert(payments);
    if (error) throw error;
    closeModal('paymentModal');
    toast('Payment records saved successfully.');
    await refreshData(false);
  } catch (error) {
    toast(error.message);
  }
}

function renderPaymentRecords() {
  const records = state.payments.slice().sort(function (a, b) { return String(b.createdAt || b.dateSettled || '').localeCompare(String(a.createdAt || a.dateSettled || '')); });

  $('paymentsTable').innerHTML = records.map(function (payment) {
    const order = state.orders.find(function (o) { return String(o.id) === String(payment.orderId); });
    
    // NEW: Generate the confirm/revert buttons
    let actionHtml = '';
    if (payment.status === 'Pending') {
      actionHtml = '<button class="btn-action confirm" data-confirm-payment="' + payment.id + '">Confirm</button>';
    } else {
      actionHtml = '<button class="btn-action revert" data-revert-payment="' + payment.id + '">Revert</button>';
    }

    return '<tr>' +
      '<td>' + escapeHTML(order ? order.name : 'Archived order') + '</td>' +
      '<td>' + escapeHTML(payment.method || '—') + '</td>' +
      '<td><strong>' + money(payment.amount) + '</strong></td>' +
      '<td><span class="payment-pill ' + (payment.status === 'Confirmed' ? 'confirmed' : '') + '">' + escapeHTML(payment.status || 'Pending') + '</span></td>' +
      '<td>' + escapeHTML(payment.dateSettled || '—') + '</td>' +
      '<td>' + actionHtml + '</td>' +
    '</tr>';
  }).join('');

  $('paymentsEmpty').classList.toggle('hidden', records.length > 0);

  const confirmed = records.filter(function (p) { return p.status === 'Confirmed'; }).reduce(function (sum, p) { return sum + Number(p.amount || 0); }, 0);
  const pending = records.filter(function (p) { return p.status === 'Pending'; }).reduce(function (sum, p) { return sum + Number(p.amount || 0); }, 0);
  const outstanding = state.orders.filter(function (o) { return o.status !== 'Cancelled'; }).reduce(function (sum, o) { return sum + getOrderBalance(o); }, 0);

  $('paymentCollected').textContent = money(confirmed);
  $('paymentPending').textContent = money(pending);
  $('paymentOutstanding').textContent = money(outstanding);
}

// NEW: Update payment status
async function updatePaymentStatus(paymentId, newStatus) {
  try {
    const updates = { status: newStatus };
    if (newStatus === 'Confirmed') {
      updates.dateSettled = todayISO();
    } else {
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

// -----------------------------------------------------------------------------
// Admin Login
// -----------------------------------------------------------------------------
function openAdminLogin() {
  $('adminEmail').value = '';
  $('adminPassword').value = '';
  $('adminLoginMessage').textContent = '';
  openModal('adminModal');
}

async function handleAdminLogin(event) {
  event.preventDefault();
  const email = $('adminEmail').value.trim();
  const password = $('adminPassword').value;
  const submitButton = $('adminForm').querySelector('button[type="submit"]');

  if (!state.supabase || !state.supabase.auth) {
    $('adminLoginMessage').textContent = 'Supabase Authentication is unavailable. Check your connection and try again.';
    return;
  }

  submitButton.disabled = true;
  $('adminLoginMessage').textContent = 'Signing in…';
  try {
    const { data, error } = await state.supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
    state.adminSession = data.session;
    closeModal('adminModal');
    toast('Signed in successfully.');
    await refreshData(false);
    navigate('dashboard');
  } catch (error) {
    $('adminLoginMessage').textContent = error.message || 'Sign in failed. Check your email and password.';
    $('adminPassword').value = '';
  } finally {
    submitButton.disabled = false;
  }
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
  
  // Admin Login triggers
  $('adminLoginBtn').addEventListener('click', openAdminLogin);
  $('adminForm').addEventListener('submit', handleAdminLogin);

  $('addItemBtn').addEventListener('click', function () { addItemRow(); });

  $('orderType').addEventListener('change', updateHandlerOptions);
  $('handler').addEventListener('change', updateHandlerOtherVisibility);
  $('seller').addEventListener('change', updateSellerOtherVisibility);

  $('province').addEventListener('change', function () { $('city').value = ''; $('barangay').value = ''; $('barangay').disabled = true; loadCities(); });
  $('city').addEventListener('change', function () { $('barangay').value = ''; loadBarangays(); });

  $('orderForm').addEventListener('submit', function (event) { event.preventDefault(); saveOrder('Ongoing'); });
  $('saveDraftBtn').addEventListener('click', function () { saveOrder('Draft'); });
  $('paymentForm').addEventListener('submit', savePayments);
  $('addPaymentRowBtn').addEventListener('click', addPaymentRow);

  $('orderSearch').addEventListener('input', renderOrders);
  $('orderStatusFilter').addEventListener('change', renderOrders);
  $('orderSellerFilter').addEventListener('change', renderOrders);

  document.querySelectorAll('[data-close]').forEach(function (button) { button.addEventListener('click', function () { closeModal(button.dataset.close); }); });
  document.querySelectorAll('.modal-backdrop').forEach(function (backdrop) { backdrop.addEventListener('click', function (event) { if (event.target === backdrop) closeModal(backdrop.id); }); });

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') {
      const openBackdrop = document.querySelector('.modal-backdrop.open');
      if (openBackdrop) closeModal(openBackdrop.id);
    }
  });

  document.addEventListener('click', function (event) {
    const payButton = event.target.closest('[data-pay]');
    const editButton = event.target.closest('[data-edit]');
    const deleteButton = event.target.closest('[data-delete]');
    const confirmBtn = event.target.closest('[data-confirm-payment]');
    const revertBtn = event.target.closest('[data-revert-payment]');

    if (payButton) openPayment(payButton.dataset.pay);
    if (editButton) editOrder(editButton.dataset.edit);
    if (deleteButton) deleteOrder(deleteButton.dataset.delete);
    if (confirmBtn) updatePaymentStatus(confirmBtn.dataset.confirmPayment, 'Confirmed');
    if (revertBtn) updatePaymentStatus(revertBtn.dataset.revertPayment, 'Pending');
  });
}

async function initializeApp() {
  const dateLabel = $('todayLabel');
  if (dateLabel) dateLabel.textContent = new Date().toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  if ($('orderDate')) $('orderDate').value = todayISO();

  bindEvents();
  // Keep the interface interactive even when the external database library is offline.
  try {
    if (window.supabase && typeof window.supabase.createClient === 'function') {
      state.supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
      const { data, error } = await state.supabase.auth.getSession();
      if (error) throw error;
      state.adminSession = data.session;
      state.supabase.auth.onAuthStateChange(function (_event, session) {
        state.adminSession = session;
      });
    }
  } catch (error) {
    console.error('Could not initialize the database client:', error);
  }
  if (!state.supabase) {
    setConnected(false, 'Backend unavailable');
  }
  refreshData(); 
}

document.addEventListener('DOMContentLoaded', initializeApp);
