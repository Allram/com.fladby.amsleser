import { createServer, RequestListener } from 'node:http';
import { AddressInfo } from 'node:net';
import { after } from 'node:test';

// A stand-in reader on localhost, closed when the test file is done. Gives its host:port.
export async function serve(listener: RequestListener): Promise<string> {
  const server = createServer(listener);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  after(() => {
    server.closeAllConnections();
    server.close();
  });
  return `127.0.0.1:${(server.address() as AddressInfo).port}`;
}
