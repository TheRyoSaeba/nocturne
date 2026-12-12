import type { EventEmitter } from 'node:events';
import type { TLSSocket } from 'node:tls';

const CAST_CHANNEL_PROTO = `
syntax = "proto2";
package extensions.api.cast_channel;
message CastMessage {
  enum ProtocolVersion { CASTV2_1_0 = 0; }
  required ProtocolVersion protocol_version = 1;
  required string source_id = 2;
  required string destination_id = 3;
  required string namespace = 4;
  enum PayloadType { STRING = 0; BINARY = 1; }
  required PayloadType payload_type = 5;
  optional string payload_utf8 = 6;
  optional bytes payload_binary = 7;
}
message AuthChallenge {}
message AuthResponse {
  required bytes signature = 1;
  required bytes client_auth_certificate = 2;
  repeated bytes client_ca = 3;
}
message AuthError {
  enum ErrorType { INTERNAL_ERROR = 0; NO_TLS = 1; }
  required ErrorType error_type = 1;
}
message DeviceAuthMessage {
  optional AuthChallenge challenge = 1;
  optional AuthResponse response = 2;
  optional AuthError error = 3;
}
`;

export interface CastClient extends EventEmitter {
  socket: TLSSocket | null;
  ps: object | null;
  connect(options: { host: string; port: number }, callback: () => void): void;
  send(sourceId: string, destinationId: string, namespace: string, data: string): void;
  close(): void;
}

let Client: (new () => CastClient) | null = null;

export function createCastClient(): CastClient {
  if (!Client) {
    const protobuf = require('protobufjs');
    const load = protobuf.load;
    protobuf.load = function (this: unknown, file: unknown, ...rest: unknown[]) {
      const callback = rest[rest.length - 1];
      if (typeof file === 'string' && file.endsWith('cast_channel.proto') && typeof callback === 'function') {
        const { root } = protobuf.parse(CAST_CHANNEL_PROTO);
        queueMicrotask(() => callback(null, root));
        return undefined;
      }
      return load.call(this, file, ...rest);
    };
    try {
      Client = require('castv2').Client;
    } finally {
      protobuf.load = load;
    }
  }
  return new Client!();
}
