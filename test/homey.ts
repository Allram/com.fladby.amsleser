// Stands in for the 'homey' module, which only exists on a Homey, so the device and driver can
// be tested. Import this before them.
// The paths are those of the compiled file in .homeybuild/test, and nothing here is published.
/* eslint-disable node/no-missing-require, node/no-unpublished-require, global-require */
import Module from 'node:module';

const modules = Module as unknown as { _load(request: string, ...rest: unknown[]): unknown };
const load = modules._load;
modules._load = function stubbed(request, ...rest) {
  if (request === 'homey') return { Device: Object, Driver: Object };
  return load.call(this, request, ...rest);
};

const manifest = require('../../drivers/amsreader/driver.compose.json');
const locale = require('../../locales/no.json');

const translate = (key: string) => key.split('.').reduce((node: any, part) => node?.[part], locale) ?? key;

// A device with what the code uses of Homey.Device, holding its values in memory.
export function fakeDevice(overrides: {
  settings?: object; values?: Record<string, unknown>; capabilities?: string[]; ssdpId?: string;
} = {}) {
  const Device = require('../drivers/amsreader/device');
  const device = new Device();
  const settings: Record<string, any> = {
    address: '192.168.1.50', username: '', password: '', poll_interval: 10, estimate_l2: false, ...overrides.settings,
  };
  const values = new Map(Object.entries(overrides.values ?? {}));
  const caps = new Set<string>(overrides.capabilities ?? manifest.capabilities);
  const titles = new Map<string, object>();
  const log = {
    triggers: [] as [string, any, any][], removed: [] as string[], added: [] as string[], warnings: [] as string[],
  };
  Object.assign(device, {
    driver: { manifest },
    homey: {
      __: translate,
      setInterval: () => 1,
      clearInterval: () => {},
      flow: {
        getDeviceTriggerCard: (id: string) => ({
          trigger: async (_: unknown, tokens: object, state: object) => log.triggers.push([id, tokens, state]),
        }),
      },
    },
    log: () => {},
    error: () => {},
    getData: () => ({ id: 'chip-1' }),
    getSettings: () => ({ ...settings }),
    getSetting: (key: string) => settings[key],
    setSettings: async (changed: object) => Object.assign(settings, changed),
    getStoreValue: (key: string) => (key === 'ssdpId' ? overrides.ssdpId : undefined),
    hasCapability: (cap: string) => caps.has(cap),
    addCapability: async (cap: string) => {
      caps.add(cap);
      log.added.push(cap);
    },
    removeCapability: async (cap: string) => {
      caps.delete(cap);
      values.delete(cap);
      log.removed.push(cap);
    },
    getCapabilityValue: (cap: string) => values.get(cap) ?? null,
    setCapabilityValue: async (cap: string, value: unknown) => {
      if (!caps.has(cap)) throw new Error(`Invalid Capability: ${cap}`);
      values.set(cap, value);
    },
    getCapabilityOptions: (cap: string) => titles.get(cap) ?? manifest.capabilitiesOptions[cap] ?? {},
    setCapabilityOptions: async (cap: string, options: object) => titles.set(cap, options),
    getAvailable: () => true,
    setAvailable: async () => {},
    setUnavailable: async () => {},
    setWarning: async (message: string) => log.warnings.push(message),
    unsetWarning: async () => {},
  });
  return {
    device, settings, values, log,
  };
}

// The driver's pair handlers. discovered holds the addresses each discovery strategy has found,
// devices the ones already added.
export async function fakeDriver({ discovered = {}, devices = [] }: {
  discovered?: Record<string, { address: string; id: string }[]>; devices?: ReturnType<typeof fakeDevice>[];
} = {}) {
  const Driver = require('../drivers/amsreader/driver');
  const driver = new Driver();
  const handlers: Record<string, (data?: unknown) => Promise<any>> = {};
  Object.assign(driver, {
    homey: {
      __: translate,
      discovery: { getStrategy: (id: string) => ({ getDiscoveryResults: () => ({ ...discovered[id] }) }) },
    },
    error: () => {},
    getDevices: () => devices.map(({ device }) => device),
  });
  await driver.onPair({
    setHandler: (name: string, handler: (data?: unknown) => Promise<any>) => {
      handlers[name] = handler;
    },
  });
  return { discover: () => handlers.discover(), connect: (data: unknown) => handlers.connect(data) };
}
