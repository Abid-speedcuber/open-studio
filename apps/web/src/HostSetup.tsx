import { useState } from 'react';
import type { HostSettings } from '../../../packages/platform/src/index';
export function HostSetup({
  destination,
  availableBytes,
  settings,
  onChange,
  onChoose,
}: {
  destination: string;
  availableBytes: number;
  settings: HostSettings;
  onChange: (value: HostSettings) => void;
  onChoose: () => void;
}) {
  const initialTurn = settings.iceConfig.iceServers.find((s) =>
    (Array.isArray(s.urls) ? s.urls[0] : s.urls).startsWith('turn'),
  );
  const [stun, setStun] = useState(() =>
    settings.iceConfig.iceServers
      .filter((s) =>
        /^stuns?:/.test(Array.isArray(s.urls) ? s.urls[0] : s.urls),
      )
      .flatMap((s) => (Array.isArray(s.urls) ? s.urls : [s.urls]))
      .join(','),
  );
  const [turnUrl, setTurnUrl] = useState(String(initialTurn?.urls || ''));
  const [username, setUsername] = useState(initialTurn?.username || '');
  const [credential, setCredential] = useState(initialTurn?.credential || '');
  function changeIce(
    stunUrls: string,
    turnUrl: string,
    username: string,
    credential: string,
  ) {
    setStun(stunUrls);
    setTurnUrl(turnUrl);
    setUsername(username);
    setCredential(credential);
    onChange({
      ...settings,
      iceConfig: {
        ...settings.iceConfig,
        iceServers: [
          ...stunUrls
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
            .map((urls) => ({ urls })),
          ...(turnUrl ? [{ urls: turnUrl, username, credential }] : []),
        ],
      },
    });
  }
  return (
    <div className="host-setup">
      <h3>Native recording destination</h3>
      <button onClick={onChoose}>Choose recording folder</button>
      <p className="muted">
        {destination || 'Choose a folder before creating a studio.'}
        {availableBytes > 0
          ? ` · ${(availableBytes / 1024 ** 3).toFixed(1)} GiB available`
          : ''}
      </p>
      <label className="switch-row">
        Unlimited recording storage
        <input
          type="checkbox"
          checked={settings.quotaGiB === 0}
          onChange={(event) =>
            onChange({ ...settings, quotaGiB: event.target.checked ? 0 : 50 })
          }
        />
      </label>
      {settings.quotaGiB !== 0 && (
        <label>
          Session storage budget (GiB)
          <input
            type="number"
            min="0.01"
            max="10000"
            step="0.01"
            value={settings.quotaGiB}
            onChange={(event) =>
              onChange({ ...settings, quotaGiB: Number(event.target.value) })
            }
          />
        </label>
      )}
      <h3>Network setup</h3>
      <label>
        Connection method
        <select
          value={settings.listenHost}
          onChange={(e) =>
            onChange({
              ...settings,
              listenHost: e.target.value as HostSettings['listenHost'],
            })
          }
        >
          <option value="127.0.0.1">Localhost / host-managed tunnel</option>
          <option value="0.0.0.0">
            Direct IPv4 via my HTTPS reverse proxy
          </option>
          <option value="::">Direct IPv6 via my HTTPS reverse proxy</option>
        </select>
      </label>
      <label>
        Studio listening port
        <input
          type="number"
          min="0"
          max="65535"
          value={settings.port}
          onChange={(e) =>
            onChange({ ...settings, port: Number(e.target.value) })
          }
        />
      </label>
      <label>
        My public HTTPS endpoint (optional)
        <input
          type="url"
          placeholder="https://studio.example.com"
          value={settings.publicUrl}
          onChange={(e) => onChange({ ...settings, publicUrl: e.target.value })}
        />
      </label>
      <p className="muted">
        Loopback is the default. Configure your own trusted HTTPS tunnel or
        reverse proxy for remote guests. No tunnel, firewall change, port
        forwarding or external service is created automatically. CGNAT cannot be
        diagnosed reliably from a local listener.
      </p>
      <details>
        <summary>STUN and TURN configuration</summary>
        <label>
          STUN URLs (comma separated)
          <input
            placeholder="stun:your-stun.example:3478"
            value={stun}
            onChange={(e) =>
              changeIce(e.target.value, turnUrl, username, credential)
            }
          />
        </label>
        <label>
          TURN URL
          <input
            placeholder="turns:your-relay.example:5349"
            value={turnUrl}
            onChange={(e) =>
              changeIce(stun, e.target.value, username, credential)
            }
          />
        </label>
        <label>
          TURN username
          <input
            autoComplete="off"
            value={username}
            onChange={(e) =>
              changeIce(stun, turnUrl, e.target.value, credential)
            }
          />
        </label>
        <label>
          TURN temporary credential
          <input
            type="password"
            autoComplete="off"
            value={credential}
            onChange={(e) => changeIce(stun, turnUrl, username, e.target.value)}
          />
        </label>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={settings.iceConfig.iceTransportPolicy === 'relay'}
            onChange={(e) =>
              onChange({
                ...settings,
                iceConfig: {
                  ...settings.iceConfig,
                  iceTransportPolicy: e.target.checked ? 'relay' : 'all',
                },
              })
            }
          />{' '}
          Relay-only WebRTC
        </label>
        <p className="muted">
          ICE credentials are shared only with authenticated room participants
          and kept in memory. Use your own temporary relay credentials. TURN may
          carry media and recording traffic and can incur costs. An HTTPS tunnel
          only carries guest assets and signaling; it does not guarantee media
          connectivity.
        </p>
      </details>
    </div>
  );
}
