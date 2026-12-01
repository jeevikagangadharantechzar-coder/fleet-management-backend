import Settings, { FRAUD_DEFAULTS } from '../models/Settings.js';
import AppError from '../utils/AppError.js';
import { recordAudit } from './audit.service.js';

let cache = null; // single document, re-read after every save

// lean() skips schema defaults, so groups added after a company's settings were created are filled in here
const withDefaults = (doc) => doc && { ...doc, exchangeRates: doc.exchangeRates || [], fraudChecks: { ...FRAUD_DEFAULTS, ...(doc.fraudChecks || {}) } };

export async function getSettings() {
  if (cache) return cache;
  const doc = await Settings.findOneAndUpdate({ _id: 'company' }, { $setOnInsert: { _id: 'company' } }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }).lean();
  cache = withDefaults(doc);
  return cache;
}

// Every ISO 4217 code Node knows (~160 currencies)
const CURRENCIES = new Set(Intl.supportedValuesOf('currency'));

const cleanList = (list) => [...new Set((list || []).map((v) => String(v).trim()).filter(Boolean))];

export async function updateSettings(actor, data, meta = {}) {
  const before = await getSettings();
  const set = {};

  if (data.company) {
    for (const k of ['name', 'email', 'phone', 'address', 'currency']) {
      if (data.company[k] !== undefined) set[`company.${k}`] = data.company[k];
    }
    if (data.company.currency !== undefined) {
      const code = String(data.company.currency).trim().toUpperCase();
      if (!CURRENCIES.has(code)) throw new AppError(`"${data.company.currency}" is not a known currency code (e.g. INR, USD, AED, EUR).`, 400);
      set['company.currency'] = code;
      // Rates are relative to the company currency: a new currency makes them wrong
      if (code !== before.company.currency && data.exchangeRates === undefined) {
        set.exchangeRates = [];
        set.exchangeRatesUpdatedAt = null;
      }
    }
  }
  if (data.exchangeRates !== undefined) {
    if (!Array.isArray(data.exchangeRates)) throw new AppError('Exchange rates must be a list.', 400);
    const company = set['company.currency'] || before.company.currency;
    const seen = new Set();
    set.exchangeRates = data.exchangeRates
      .filter((r) => r && r.currency)
      .map((r) => {
        const currency = String(r.currency).trim().toUpperCase();
        const rate = Number(r.rate);
        if (!CURRENCIES.has(currency)) throw new AppError(`"${r.currency}" is not a known currency code.`, 400);
        if (currency === company) throw new AppError(`${currency} is the company currency – it needs no rate.`, 400);
        if (seen.has(currency)) throw new AppError(`${currency} is listed twice.`, 400);
        if (!Number.isFinite(rate) || rate <= 0) throw new AppError(`Enter a rate above 0 for ${currency}.`, 400);
        seen.add(currency);
        return { currency, rate: Math.round(rate * 1e6) / 1e6 };
      });
    set.exchangeRatesUpdatedAt = new Date();
  }
  for (const k of ['licenceClasses', 'vehicleDocumentTypes', 'expenseCategories', 'maintenanceTypes']) {
    if (data[k] !== undefined) {
      const list = cleanList(data[k]);
      if (!list.length) throw new AppError('Option lists cannot be empty.', 400);
      set[k] = k === 'licenceClasses' ? list.map((v) => v.toUpperCase()) : list;
    }
  }
  if (data.vehicleTypes !== undefined) {
    const seen = new Set();
    const types = (data.vehicleTypes || [])
      .map((t) => ({ name: String(t.name || '').trim(), licenceClass: String(t.licenceClass || '').trim().toUpperCase() }))
      .filter((t) => t.name && !seen.has(t.name.toLowerCase()) && seen.add(t.name.toLowerCase()));
    if (!types.length) throw new AppError('At least one vehicle type is required.', 400);
    set.vehicleTypes = types;
  }
  if (data.alertWindows !== undefined) {
    const days = [...new Set(data.alertWindows.map(Number).filter((n) => Number.isInteger(n) && n > 0 && n <= 365))].sort((a, b) => b - a);
    if (!days.length) throw new AppError('Add at least one alert window (days).', 400);
    set.alertWindows = days;
  }
  if (data.trips?.requireApproval !== undefined) set['trips.requireApproval'] = !!data.trips.requireApproval;
  for (const [group, keys] of Object.entries({ expenses: ['receiptRequired', 'highValueThreshold', 'maxReceiptMb'], maintenance: ['serviceIntervalKm', 'serviceDueWarningKm'] })) {
    for (const k of keys) {
      if (data[group]?.[k] !== undefined) set[`${group}.${k}`] = data[group][k];
    }
  }
  if (data.fraudChecks) {
    for (const k of ['fuelPricePerLitre', 'fuelPriceTolerancePct', 'fuelEfficiencyTolerancePct', 'offRouteKm']) {
      if (data.fraudChecks[k] !== undefined) {
        const n = Number(data.fraudChecks[k]);
        if (!Number.isFinite(n) || n < 0) throw new AppError('Fraud-check numbers must be zero or more.', 400);
        set[`fraudChecks.${k}`] = n;
      }
    }
    for (const k of ['requireOdometerPhoto', 'requireLocation']) {
      if (data.fraudChecks[k] !== undefined) set[`fraudChecks.${k}`] = !!data.fraudChecks[k];
    }
  }
  set.updatedBy = actor._id;

  const after = await Settings.findOneAndUpdate({ _id: 'company' }, { $set: set }, { returnDocument: 'after', runValidators: true }).lean();
  cache = withDefaults(after);
  await recordAudit({ actor, action: 'settings.update', entityType: 'settings', entityId: null, before, after, ip: meta.ip });
  return cache;
}

export function invalidateSettingsCache() {
  cache = null;
}

/*
 * Today's rates from a free public service (open.er-api.com, ~160 currencies, updated daily).
 * Nothing is saved: the admin reviews / edits the numbers in Settings and saves them.
 * Only the company currency code is sent. RATES_URL=off in .env disables this.
 * Returns { base, rates: { AED: 25.37, USD: 93.15, ... }, updatedAt, source }  (1 unit = rate x base)
 */
export async function fetchLatestRates() {
  const url = process.env.RATES_URL || 'https://open.er-api.com/v6/latest';
  if (url.toLowerCase() === 'off') throw new AppError('Online exchange rates are turned off on this server (RATES_URL=off). Enter the rates by hand.', 400);
  const { company } = await getSettings();
  let json;
  try {
    const res = await fetch(`${url.replace(/\/$/, '')}/${encodeURIComponent(company.currency)}`, { signal: AbortSignal.timeout(10000), headers: { Accept: 'application/json' } });
    json = await res.json();
  } catch {
    throw new AppError('Could not reach the exchange-rate service. Check the internet connection or enter the rates by hand.', 502);
  }
  if (json?.result !== 'success' || !json.rates) throw new AppError('The exchange-rate service did not return rates for this currency. Enter them by hand.', 502);
  const rates = {};
  for (const [code, perBase] of Object.entries(json.rates)) {
    if (code !== company.currency && perBase > 0) rates[code] = Number((1 / perBase).toPrecision(6));
  }
  return { base: company.currency, rates, updatedAt: json.time_last_update_utc ? new Date(json.time_last_update_utc) : new Date(), source: 'open.er-api.com' };
}
