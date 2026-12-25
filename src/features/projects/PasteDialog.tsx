import { useState } from 'react';
import { Button } from '@/ui/Button';
import { Dialog } from '@/ui/Dialog';
import { TextArea } from '@/ui/form';
import { plural } from '@/ui/format';

/** A table copied from a spreadsheet or a web page, as a file that opens like any other. */
export const pastedFile = (text: string) => new File([text], 'Pasted table.csv');
/** Copied cells are separated by tabs or lines. Anything else is probably not meant for this page. */
export const looksLikeTable = (text: string) => /\S/.test(text) && text.trim().includes('\n') && /[\t,;|]/.test(text);

export function PasteDialog({ onClose, onOpen }: { onClose: () => void; onOpen: (text: string) => void }) {
  const [text, setText] = useState('');
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).length;
  return (
    <Dialog title="Paste a table" onClose={onClose}>
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (lines > 1) onOpen(text);
        }}
      >
        <p className="text-sm leading-relaxed text-muted">Copy cells in Excel, Google Sheets or a web page, with the column names in the first row, and paste them here.</p>
        <TextArea aria-label="Cells" rows={9} spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} className="font-mono text-xs whitespace-pre" />
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={lines < 2}>
            Open the table
          </Button>
          <span role="status" className="text-sm text-muted">
            {lines > 1 ? `${plural(lines - 1, 'row')} below the names` : lines === 1 ? 'At least two rows are needed.' : ''}
          </span>
        </div>
      </form>
    </Dialog>
  );
}
