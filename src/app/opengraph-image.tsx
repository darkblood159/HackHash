// src/app/opengraph-image.tsx → the default link-preview picture (/opengraph-image).
//
// What Discord, Slack, X and friends show when someone pastes a HackHash link
// that has no better picture. Drawn at build time with next/og from the site's
// own colours (tailwind.config.ts: base #161320, phosphor #00d084), so there is
// no image file to keep in sync and nothing fetched from anywhere.
import { ImageResponse } from 'next/og';

export const alt = 'HackHash — Community-verified ROM hack database';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          padding: '80px',
          background: '#161320',
          color: '#f3f1fa',
          borderLeft: '16px solid #00d084',
        }}
      >
        <div style={{ display: 'flex', fontSize: 120, fontWeight: 800, letterSpacing: -3 }}>
          <span>Hack</span>
          <span style={{ color: '#00d084' }}>Hash</span>
        </div>
        <div style={{ display: 'flex', fontSize: 44, marginTop: 24, color: '#b9b4cc' }}>
          Community-verified database for ROM hacks, translations and homebrew
        </div>
        <div style={{ display: 'flex', fontSize: 30, marginTop: 56, color: '#00d084' }}>
          File hashes and patches. Never the games themselves.
        </div>
      </div>
    ),
    { ...size }
  );
}
