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
import { Download } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Button } from '@/components/ui/button'

import {
  logMediaDownloadUrl,
  logMediaEntries,
  type LogMediaEntry,
} from '../lib/log-media'
import type { LogOtherData } from '../types'
import { MediaViewerDialog } from './dialogs/media-viewer-dialog'

function LogMediaRow(props: {
  entry: LogMediaEntry
  onView: (entry: LogMediaEntry) => void
}) {
  const { t } = useTranslation()
  return (
    <div className='bg-muted/40 flex min-w-0 items-center gap-1 rounded-md px-2 py-1'>
      <button
        type='button'
        className='text-primary min-w-0 flex-1 truncate text-left font-mono text-[11px] hover:underline'
        title={props.entry.url}
        onClick={() => props.onView(props.entry)}
      >
        {props.entry.url}
      </button>
      <CopyButton
        value={props.entry.url}
        size='icon'
        tooltip={t('Copy Link')}
        aria-label={t('Copy Link')}
        className='size-6'
      />
      <Button
        variant='ghost'
        size='icon'
        className='size-6'
        nativeButton={false}
        aria-label={t('Download')}
        render={<a href={logMediaDownloadUrl(props.entry.url)} download />}
      >
        <Download className='size-3.5' />
      </Button>
    </div>
  )
}

export function LogMediaPreview(props: { other: LogOtherData | null }) {
  const entries = logMediaEntries(props.other)
  const [viewerEntry, setViewerEntry] = useState<LogMediaEntry | null>(null)
  if (entries.length === 0) return null

  return (
    <div className='min-w-0 space-y-2'>
      {entries.map((entry) => (
        <LogMediaRow key={entry.key} entry={entry} onView={setViewerEntry} />
      ))}
      <MediaViewerDialog
        open={viewerEntry !== null}
        onOpenChange={(open) => {
          if (!open) setViewerEntry(null)
        }}
        entry={viewerEntry}
      />
    </div>
  )
}
