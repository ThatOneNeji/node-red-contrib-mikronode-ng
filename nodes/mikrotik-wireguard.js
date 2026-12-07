module.exports = function (RED) {
    'use strict';

    const MikroNode = require('@thatoneneji/mikronode-ng');
    const createMonitorNode = require('./lib/monitor-node');

    // print returns secrets in plain text: the interface's "private-key", a peer's
    // "preshared-key" and, since RouterOS 7.15, a peer's "private-key" (for generated
    // client configs). This node only monitors, so they never leave it: masked the same
    // way as mikronode-ng's examples/monitorWireguard.js.
    const SECRETS = ['private-key', 'preshared-key'];

    function redact(row) {
        SECRETS.forEach(function (key) {
            if (key in row) {
                row[key] = '<redacted>';
            }
        });
        return row;
    }

    const feature = {
        topic: 'wireguard',
        // WireGuard has no .../monitor command (unlike ovpn-client): a tunnel's live
        // state is in the peer table itself ("last-handshake", absent until the first
        // handshake, "rx"/"tx" bytes, "current-endpoint-address"/"-port"). Each peer row
        // carries its own "interface", so one command covers every tunnel, and a
        // ".section" number that goes up by one each interval (0, 1, ...), so a flow
        // can group one tick's rows. Mirrors mikronode-ng's examples/monitorWireguard.js;
        // fields confirmed on a device 2026-12-07 (peers do carry both "private-key"
        // and "preshared-key").
        //
        // Optional one-shot list of the WireGuard interfaces themselves (name,
        // listen-port, mtu, public-key, running, disabled) as the first message, told
        // apart from the peer updates by msg.cmd.
        snapshotCommand: function (config) {
            return config.listInterfaces === false ? null : '/interface/wireguard/print';
        },
        buildSnapshotParams: function () {
            return {};
        },
        // Always periodic, like the example: last-handshake and rx/tx are counters that
        // change all the time. Whether peers/listen reports them at all is untested.
        command: '/interface/wireguard/peers/print',
        buildParams: function (config) {
            return { '=interval': config.interval || '5' };
        },
        transformPayload: function (rows) {
            return rows.map(redact);
        }
    };

    RED.nodes.registerType('mikrotik-wireguard', createMonitorNode(RED, MikroNode, feature));
};
