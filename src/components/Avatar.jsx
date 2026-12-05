import React from 'react';
import {Avatar as AstryxAvatar} from '@astryxdesign/core/Avatar';
import {Icon} from '@astryxdesign/core/Icon';

/**
 * The app's one avatar. With `icon` it draws that icon in a circle (the section title
 * badges); without it, a person: their photo, or the default person icon.
 * Both share the same sizes, so a badge lines up with the user avatar in the side nav.
 */
export default function Avatar({icon, size = 'md', ...props}) {
  if (!icon) return <AstryxAvatar size={size} {...props} />;
  return (
    <span className="avatar-icon" data-size={size} aria-hidden>
      <Icon icon={icon} size={size === 'lg' ? 'md' : 'sm'} color="secondary" />
    </span>
  );
}
