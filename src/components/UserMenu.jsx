import React, {useRef} from 'react';
import {Avatar} from '@astryxdesign/core/Avatar';
import {DropdownMenu} from '@astryxdesign/core/DropdownMenu';
import {HStack, VStack} from '@astryxdesign/core/Layout';
import {Text} from '@astryxdesign/core/Text';
import {CaretUpDownIcon} from '@phosphor-icons/react/dist/csr/CaretUpDown';
import {ImageIcon} from '@phosphor-icons/react/dist/csr/Image';
import {SignOutIcon} from '@phosphor-icons/react/dist/csr/SignOut';
import {TrashIcon} from '@phosphor-icons/react/dist/csr/Trash';
import {api, attempt, upload} from '../lib/app.js';

const ROLE = {admin: 'מנהל', member: 'צוות'};

/**
 * Bottom of the side nav: who is signed in (photo, or a person icon when there is none).
 * Clicking it opens the account menu: change or remove photo, and sign out.
 */
export default function UserMenu({user, isCollapsed, onChanged, onSignOut}) {
  const picker = useRef(null);
  const label = user.name || user.email;

  const setAvatar = async (avatarId) => {
    if (await attempt(() => api('v1/me', {method: 'PATCH', body: {avatarId}}), avatarId ? 'התמונה עודכנה' : 'התמונה הוסרה')) onChanged();
  };
  const choose = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const saved = await attempt(() => upload(file));
    if (saved) await setAvatar(saved.id);
  };

  // No name on the Avatar: without a photo it then shows the default person icon, not initials.
  const avatar = <Avatar src={user.avatarUrl || undefined} alt={label} size="md" tooltip={false} />;

  const items = [
    {id: 'photo', label: user.hasUploadedAvatar ? 'החלפת תמונה' : 'העלאת תמונה', icon: ImageIcon, onClick: () => picker.current?.click()},
    ...(user.hasUploadedAvatar ? [{id: 'remove', label: 'הסרת התמונה', icon: TrashIcon, onClick: () => setAvatar(null)}] : []),
    {type: 'divider'},
    {id: 'signout', label: 'התנתקות', icon: SignOutIcon, variant: 'destructive', onClick: onSignOut},
  ];

  return (
    <>
      <input ref={picker} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={choose} />
      <DropdownMenu
        items={items}
        placement="above"
        alignment="start"
        menuWidth={220}
        header={(
          <VStack gap={0.5} padding={3}>
            <Text weight="semibold">{label}</Text>
            {user.name && <Text type="supporting" color="secondary"><bdi>{user.email}</bdi></Text>}
          </VStack>
        )}
        renderTrigger={(props) => (
          <button type="button" className="user-menu-trigger" aria-label={`החשבון של ${label}`} {...props}>
            {isCollapsed ? avatar : (
              <HStack gap={2} vAlign="center">
                {avatar}
                <VStack gap={0} className="user-menu-text">
                  <Text weight="semibold" maxLines={1}>{label}</Text>
                  <Text type="supporting" color="secondary">{ROLE[user.role] || ''}</Text>
                </VStack>
                <CaretUpDownIcon className="user-menu-caret" aria-hidden />
              </HStack>
            )}
          </button>
        )}
      />
    </>
  );
}
