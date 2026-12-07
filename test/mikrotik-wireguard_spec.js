const should = require('should');
const EventEmitter = require('events');
const helper = require('node-red-node-test-helper');
const mikrotikConfigNode = require('../nodes/mikrotik-config.js');
const mikrotikWireguardNode = require('../nodes/mikrotik-wireguard.js');

helper.init(require.resolve('node-red'));

describe('mikrotik-wireguard node', function () {
    afterEach(function () {
        helper.unload();
    });

    it('should load and link to its configured device', function (done) {
        const flow = [
            { id: 'n1', type: 'mikrotik-wireguard', device: 'c1', interval: '5', wires: [[]] },
            { id: 'c1', type: 'mikrotik-config', host: '127.0.0.1', port: '18728', reconnect: false }
        ];
        const credentials = { c1: { user: 'admin', password: 'secret' } };
        helper.load([mikrotikConfigNode, mikrotikWireguardNode], flow, credentials, function () {
            const n1 = helper.getNode('n1');
            n1.device.should.have.property('id', 'c1');
            done();
        });
    });

    // Registers the node against a fake RED and an already-connected fake device. The
    // fake channel queues writes and, like the library, runs each command's callback as
    // that command starts (startNext).
    function startWith(config) {
        const writes = [];
        const sent = [];
        const channel = new EventEmitter();
        channel.write = function (command, params, cb) {
            writes.push({ command: command, params: params, cb: cb });
        };
        channel.startNext = function () {
            const next = writes.find(function (w) { return !w.started; });
            next.started = true;
            next.cb();
        };
        channel.close = function () {};

        const device = new EventEmitter();
        device.connected = true;
        device.host = 'test-host';
        device.connection = { openChannel: function () { return channel; } };

        let WireguardNode;
        const fakeRED = {
            nodes: {
                createNode: function (node, cfg) { node.id = cfg.id; },
                getNode: function () { return device; },
                registerType: function (type, ctor) { WireguardNode = ctor; }
            }
        };
        mikrotikWireguardNode(fakeRED);

        const node = new EventEmitter();
        node.status = function () {};
        node.error = function () {};
        node.debug = function () {};
        node.send = function (msg) { sent.push(msg); };
        WireguardNode.call(node, Object.assign({ id: 'n1', device: 'dev1' }, config));
        return { writes: writes, sent: sent, channel: channel };
    }

    it('should list the interfaces once, then print the peers on the interval', function () {
        const writes = startWith({ listInterfaces: true, interval: '10' }).writes;
        writes.map(function (w) { return w.command; })
            .should.eql(['/interface/wireguard/print', '/interface/wireguard/peers/print']);
        writes[0].params.should.eql({});
        writes[1].params.should.eql({ '=interval': '10' });
    });

    it('should skip the interface list when turned off, and default the interval to 5', function () {
        const writes = startWith({ listInterfaces: false }).writes;
        writes.should.have.length(1);
        writes[0].command.should.equal('/interface/wireguard/peers/print');
        writes[0].params.should.eql({ '=interval': '5' });
    });

    it('should redact private and preshared keys in interfaces and peers', function () {
        const started = startWith({ listInterfaces: true, interval: '5' });
        started.channel.startNext();
        started.channel.emit('done', [[
            '!re', '=.id=*1', '=name=wg0', '=private-key=SECRET=', '=public-key=PUB='
        ]]);
        started.channel.startNext();
        started.channel.emit('read', [[
            '!re', '=.id=*2', '=interface=wg0', '=public-key=PEER=',
            '=preshared-key=PSK=', '=private-key=CLIENT=', '=rx=1234'
        ]]);

        started.sent.map(function (m) { return m.cmd; })
            .should.eql(['/interface/wireguard/print', '/interface/wireguard/peers/print']);
        started.sent.forEach(function (m) { m.should.have.property('topic', 'wireguard'); });
        started.sent[0].payload.should.eql([
            { '.id': '*1', name: 'wg0', 'private-key': '<redacted>', 'public-key': 'PUB=' }
        ]);
        started.sent[1].payload.should.eql([{
            '.id': '*2', interface: 'wg0', 'public-key': 'PEER=',
            'preshared-key': '<redacted>', 'private-key': '<redacted>', rx: 1234
        }]);
    });

    it('should not resend the interface list on an empty peer table\'s per-tick done', function () {
        const started = startWith({ listInterfaces: true, interval: '5' });
        started.channel.startNext();
        started.channel.emit('done', [['!re', '=.id=*1', '=name=wg0']]);
        started.channel.startNext();
        started.channel.emit('done', [['!done']]);
        started.sent.should.have.length(1);
        started.sent[0].should.have.property('cmd', '/interface/wireguard/print');
    });
});
