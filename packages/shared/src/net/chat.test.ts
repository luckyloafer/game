import { describe, expect, it } from 'vitest';
import { CHAT, chatFilter, isAudioOnlySdp, normalizeChatText } from './chat';
import { signalSchema } from './protocol';

const AUDIO_SDP = 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n';

describe('chat text', () => {
  it('keeps messages to one safe, bounded line and masks blocked words', () => {
    expect(normalizeChatText('  hello\n  there  ')).toBe('hello there');
    expect(normalizeChatText('\u202eevil\u202c')).toBe('evil');
    expect(normalizeChatText('   ')).toBeNull();
    expect(normalizeChatText('x'.repeat(500))).toHaveLength(CHAT.MAX_LENGTH);
    expect(normalizeChatText('what the FUCK man')).toBe('what the **** man');
    // Whole words only: "Dickens" and "Scunthorpe" survive.
    expect(normalizeChatText('reading Dickens in Scunthorpe')).toBe(
      'reading Dickens in Scunthorpe',
    );
    const custom = chatFilter(['badword']);
    expect(custom('a BadWord!')).toBe('a *******!');
    expect(chatFilter([])('anything')).toBe('anything');
  });
});

describe('voice signalling', () => {
  it('only accepts audio-only session descriptions', () => {
    expect(isAudioOnlySdp(AUDIO_SDP)).toBe(true);
    expect(isAudioOnlySdp(`${AUDIO_SDP}m=video 9 UDP/TLS/RTP/SAVPF 96\r\n`)).toBe(false);
    expect(isAudioOnlySdp(`${AUDIO_SDP}m=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n`)).toBe(
      false,
    );
    expect(isAudioOnlySdp('v=0\r\n')).toBe(false);
    expect(signalSchema.safeParse({ to: 'abc', kind: 'offer', sdp: AUDIO_SDP }).success).toBe(true);
    expect(signalSchema.safeParse({ to: 'abc', kind: 'offer' }).success).toBe(false);
    expect(signalSchema.safeParse({ to: 'abc', kind: 'bye', sdp: AUDIO_SDP }).success).toBe(false);
    expect(signalSchema.safeParse({ to: '../x', kind: 'bye' }).success).toBe(false);
  });
});
