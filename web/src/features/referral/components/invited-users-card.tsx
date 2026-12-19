/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { Users } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { TitledCard } from '@/components/ui/titled-card'
import { getUserAvatarFallback, getUserAvatarStyle } from '@/lib/avatar'
import { formatTimestampToDate } from '@/lib/format'

import { useInvitedUsers } from '../hooks/use-invited-users'

export function InvitedUsersCard() {
  const { t } = useTranslation()
  const [page, setPage] = useState(1)
  const { query, items, totalPages } = useInvitedUsers(page)

  let body = null
  if (query.isPending) {
    body = (
      <div className='space-y-2'>
        <Skeleton className='h-12 w-full' />
        <Skeleton className='h-12 w-full' />
      </div>
    )
  } else if (query.isError) {
    body = (
      <ErrorState
        className='min-h-[160px]'
        title={t('Failed to load invited users')}
        onRetry={() => void query.refetch()}
      />
    )
  } else if (items.length === 0) {
    body = (
      <p className='text-muted-foreground py-8 text-center text-sm'>
        {t('No invited users yet')}
      </p>
    )
  } else {
    body = (
      <div className='divide-y'>
        {items.map((user) => {
          const name = user.display_name || user.username
          const avatarFallback = getUserAvatarFallback(name)
          const avatarStyle = getUserAvatarStyle(user.username || name)
          return (
            <div
              key={user.id}
              className='flex items-center justify-between gap-3 py-2.5'
            >
              <div className='flex min-w-0 items-center gap-2.5'>
                <Avatar className='size-8'>
                  <AvatarFallback
                    className='text-xs font-semibold text-white'
                    style={avatarStyle}
                  >
                    {avatarFallback}
                  </AvatarFallback>
                </Avatar>
                <div className='min-w-0'>
                  <div className='truncate text-sm font-medium'>{name}</div>
                  {user.display_name && user.display_name !== user.username ? (
                    <div className='text-muted-foreground truncate text-xs'>
                      @{user.username}
                    </div>
                  ) : null}
                </div>
              </div>
              <div className='text-muted-foreground shrink-0 text-xs'>
                {formatTimestampToDate(user.created_at, 'seconds')}
              </div>
            </div>
          )
        })}
      </div>
    )
  }

  return (
    <TitledCard
      title={t('Invited Users')}
      icon={<Users className='size-4' />}
      iconTone='info'
      disableHoverEffect
    >
      <div className='space-y-3'>
        {body}
        {totalPages > 1 ? (
          <div className='flex items-center justify-between border-t pt-3'>
            <Button
              variant='outline'
              size='sm'
              disabled={page <= 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              {t('Previous')}
            </Button>
            <span className='text-muted-foreground text-xs'>
              {page} / {totalPages}
            </span>
            <Button
              variant='outline'
              size='sm'
              disabled={page >= totalPages}
              onClick={() =>
                setPage((current) => Math.min(totalPages, current + 1))
              }
            >
              {t('Next')}
            </Button>
          </div>
        ) : null}
      </div>
    </TitledCard>
  )
}
