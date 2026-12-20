import { useIsSpeaking } from '@livekit/components-react';
import type { Participant } from 'livekit-client';
import { useParticipantAttributes, useParticipantInfo } from '@livekit/components-react';
import { useMemo, useState, type CSSProperties } from 'react';
import { cropStyle, type AvatarPick } from '../avatar';
import { useT } from '../i18n';
import { avatarOf, colorFor, nameStyleFrom, deviceOf, initials, isDeafened, personState, usesPushToTalk } from '../presence';
import { useStore } from '../store';
import { HeadphonesOff, MicOff, VolumeOff } from './Icons';
import { ChessBadge } from './Chess';
import { StyledName } from './StyledName';
import { usePersonMenu } from './VolumeMenu';

/** What's going on with someone's sound, whoever is looking. */
function usePersonState(participant: Participant) {
  const silencedForMe = useStore((s) => !participant.isLocal && s.volumes[deviceOf(participant.identity)] === 0);
  const ptt = usesPushToTalk(participant);
  const deafened = isDeafened(participant);
  return personState({ deafened, micOff: !participant.isMicrophoneEnabled && (!ptt || deafened), silencedForMe, ptt });
}

/**
 * Round avatar with the person's color, a speaking ring and a mute / deafen badge.
 * `size` in px; leave it out to take --size from the surrounding layout.
 */
export function Avatar({ participant, size }: { participant: Participant; size?: number }) {
  const t = useT();
  const speaking = useIsSpeaking(participant);
  const state = usePersonState(participant);
  const name = participant.name || participant.identity;
  // Our own picture shows right away; others' arrive as a participant attribute.
  const myAvatar = useStore((s) => s.avatar);
  const pick = participant.isLocal ? myAvatar : avatarOf(participant);
  const style = { '--c': colorFor(participant.identity), ...(size ? { '--size': `${size}px` } : {}) } as CSSProperties;

  return (
    <div className={`avatar${speaking ? ' speaking' : ''}${state.includes('deafened') ? ' deafened' : ''}`} style={style}>
      <span className="avatar-initials">{initials(name)}</span>
      {pick && <AvatarPhoto key={pick.src} pick={pick} />}
      {state.includes('micOff') && <span className="avatar-badge mic" title={t('person.micOff')}><MicOff /></span>}
      {state.includes('deafened') && <span className={`avatar-badge headphones${state.includes('micOff') ? ' paired' : ''}`} title={t('person.deafened')}><HeadphonesOff /></span>}
      {state.includes('silenced') && (
        <span className="avatar-badge mine">
          <VolumeOff />
        </span>
      )}
    </div>
  );
}

/** The cropped picture over the initials (which stay underneath if it fails to load). */
export function AvatarPhoto({ pick }: { pick: AvatarPick }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <span className="avatar-photo">
      <img src={pick.src} style={cropStyle(pick)} alt="" draggable={false} onError={() => setFailed(true)} />
    </span>
  );
}

function PersonName({ participant }: { participant: Participant }) {
  const t = useT();
  // Pasted name styles show here (call tiles and the voice strip) and nowhere else.
  const myStyle = useStore((s) => s.nameStyle);
  const myName = useStore((s) => s.name);
  // Others' renames and style changes arrive as LiveKit events: listen for them here, so the tag
  // updates at once instead of whenever the call next redraws.
  const { name: liveName } = useParticipantInfo({ participant });
  const { attributes } = useParticipantAttributes({ participant });
  const theirStyle = useMemo(() => (participant.isLocal ? null : nameStyleFrom(attributes, liveName)), [participant.isLocal, attributes, liveName]);
  const style = participant.isLocal ? myStyle : theirStyle;
  // your own tag follows your store, which changes first
  const name = (participant.isLocal && myName) || liveName || participant.identity;
  return (
    <span className="person-name">
      <span className="person-name-text">
        <StyledName name={name} style={style} />
      </span>
      {participant.isScreenShareEnabled && <span className="live-tag">{t('call.live')}</span>}
      <ChessBadge identity={participant.identity} />
    </span>
  );
}

/** A line under the name, so a muted friend can be read at a glance, not only from the badge. */
function PersonStatus({ participant }: { participant: Participant }) {
  const t = useT();
  const state = usePersonState(participant);
  return (
    <span className={`person-status${state.includes('deafened') || state.includes('micOff') ? ' off' : ''}`}>
      {state.map((s) => t(`person.${s}`)).join(' · ')}
    </span>
  );
}

/** Everyone without a camera, big and centered: what a voice call looks like most of the time. */
export function VoiceRoom({ participants }: { participants: Participant[] }) {
  const n = participants.length;
  const size = n <= 2 ? 168 : n <= 4 ? 140 : n <= 8 ? 104 : n <= 15 ? 76 : 60;
  return (
    <div className="voice-room">
      <div className="voice-room-people" style={{ '--s': `${size}px` } as CSSProperties}>
        {participants.map((p) => (
          <Person key={p.identity} participant={p} />
        ))}
      </div>
    </div>
  );
}

/** Voice-only people while someone's camera or screen is on: a slim row under the video. */
export function VoiceStrip({ participants }: { participants: Participant[] }) {
  if (!participants.length) return null;
  return (
    <div className="voice-strip">
      {participants.map((p) => (
        <Person key={p.identity} participant={p} chip />
      ))}
    </div>
  );
}

/** One person in the voice room (big) or the strip (chip). Right-click / long-press: volume. */
function Person({ participant, chip }: { participant: Participant; chip?: boolean }) {
  const menu = usePersonMenu(participant);
  return (
    <div className={chip ? 'person-chip' : 'person'} {...menu}>
      <Avatar participant={participant} size={chip ? 30 : undefined} />
      <PersonName participant={participant} />
      {!chip && <PersonStatus participant={participant} />}
    </div>
  );
}
