import Homey from 'homey';
import { AmsClient, cleanHost } from '../../lib/AmsClient';
import { AmsError } from '../../lib/AmsError';

// Shorter than the client's own deadline: the pairing page shows nothing until every address has
// answered or given up, and a reader on weak Wi-Fi can take a couple of seconds.
const DISCOVER_TIMEOUT_MS = 4000;

interface ConnectRequest {
  address: string;
  username?: string;
  password?: string;
  ssdpId?: string;
  // Picked from the discovery list rather than typed in, with the name shown there.
  discovered?: boolean;
  name?: string;
}

interface Reader {
  address: string;
  ssdpId?: string;
  name: string;
}

// The key under "errors" for a failed connect while pairing. A reader picked from the list was
// typed by no one, so it gets no advice to check its address or password.
function pairErrorCode(err: AmsError, discovered: boolean, hasLogin: boolean): string {
  if (err.code === 'auth' && !hasLogin) return 'auth_required';
  if (discovered && (err.code === 'timeout' || err.code === 'unreachable')) return 'found_unreachable';
  return err.code;
}

class AmsReaderDriver extends Homey.Driver {
  async onInit() {
    // Fires when this hour's usage went from below the card's limit to at or above it.
    this.homey.flow.getDeviceTriggerCard('hour_usage_exceeded')
      .registerRunListener(async (args, state) => state.previous < args.kwh && state.usage >= args.kwh);

    this.homey.flow.getConditionCard('meter_ok')
      .registerRunListener(async (args) => args.device.isMeterOk());

    this.homey.flow.getConditionCard('hour_usage_above')
      .registerRunListener(async (args) => args.device.getCapabilityValue('ams_hour_usage') > args.kwh);
  }

  async onPair(session: Homey.Driver.PairSession) {
    // Readers found with SSDP (the driver's strategy, which also follows a reader to a new IP)
    // and mDNS, for the list on the pairing page. Only addresses that answer /sysinfo.json, or ask
    // for a login there, are kept, since the mDNS search for http services also finds other
    // devices named ams-*.
    // A reader found at several addresses is listed once, by IPv4 when it has one. IPv6
    // link-local addresses are left out, as they need a zone to be reached.
    session.setHandler('discover', async () => {
      // The mDNS id is the device's name; the SSDP id is what follows a reader to a new address.
      const found = new Map<string, { name?: string; ssdpId?: string }>();
      for (const result of this.discoveryResults('amsreader-mdns')) found.set(result.address, { name: result.id });
      for (const result of this.discoveryResults('amsreader')) {
        found.set(result.address, { ...found.get(result.address), ssdpId: result.id });
      }
      const readers = new Map<string, Reader>();
      // Readers that are devices already are left out of the list and only counted.
      const devices: Homey.Device[] = this.getDevices();
      const ids = devices.map((device) => device.getData().id);
      const addresses = devices.map((device) => cleanHost(device.getSetting('address')));
      let added = 0;
      await Promise.all([...found]
        .filter(([address]) => !address.toLowerCase().startsWith('fe80:'))
        .map(async ([address, { name, ssdpId }]) => {
          let sysinfo;
          try {
            sysinfo = await new AmsClient(address, '', '', DISCOVER_TIMEOUT_MS).getSysinfo();
          } catch (err) {
            // A password protected reader tells nothing about itself, so it is listed by its
            // address. Connecting then asks for the login.
            if (err instanceof AmsError && err.code === 'auth') {
              if (addresses.includes(address)) added++;
              else readers.set(address, { address, ssdpId, name: name || address });
            }
            return;
          }
          if (!sysinfo?.chipId) return;
          if (ids.includes(sysinfo.chipId) || ids.includes(sysinfo.mac)) {
            added++;
            return;
          }
          // The SSDP id stays with the address that answered with it, so a device that copies
          // another reader's chipId cannot lend that reader its own id. Two IPv4 addresses with
          // the same chipId are both listed, so a copy cannot hide the real reader either.
          const reader = { address, ssdpId, name: sysinfo.hostname || address };
          const known = readers.get(sysinfo.chipId);
          if (!known || (known.address.includes(':') && !address.includes(':'))) {
            readers.set(sysinfo.chipId, reader);
          } else if (!known.address.includes(':') && !address.includes(':')) {
            readers.set(`${sysinfo.chipId}@${address}`, reader);
          }
        }));
      return { readers: [...readers.values()], added };
    });

    // Tests the connection and returns the device for Homey.createDevice() on the pairing page,
    // or the error as { error: { code, message } } so the page can lead on from it.
    session.setHandler('connect', async ({
      address, username = '', password = '', ssdpId, discovered = false, name,
    }: ConnectRequest) => {
      const host = cleanHost(address);
      const client = new AmsClient(host, username, password);
      // One request at a time: the reader serves a single client.
      let sysinfo;
      try {
        sysinfo = await client.getSysinfo();
        await client.getData();
        // Without an id there is nothing to tell this reader from another by.
        if (!sysinfo?.chipId && !sysinfo?.mac) throw new AmsError('not_reader', cleanHost(address));
      } catch (err) {
        if (!(err instanceof AmsError)) throw err;
        const code = pairErrorCode(err, discovered, username !== '');
        return { error: { code, message: this.homey.__(`errors.${code}`, { host: name || err.host }) } };
      }
      return {
        // A reader picked from the list keeps the name it was listed with, so two readers differ.
        name: (discovered && sysinfo.hostname) || this.homey.__('pair.default_name'),
        data: { id: sysinfo.chipId || sysinfo.mac },
        store: { ssdpId },
        settings: { address: host, username, password },
      };
    });
  }

  private discoveryResults(strategyId: string): { address: string; id: string }[] {
    try {
      return Object.values(this.homey.discovery.getStrategy(strategyId).getDiscoveryResults());
    } catch (err) {
      this.error(`Discovery ${strategyId}:`, (err as Error).message);
      return [];
    }
  }
}

module.exports = AmsReaderDriver;
