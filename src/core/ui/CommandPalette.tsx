import * as Dialog from "@radix-ui/react-dialog";
import { Command } from "cmdk";
import { Search } from "lucide-react";

export interface PaletteCommand {
  id: string;
  label: string;
  hint?: string;
  group?: string;
  run: () => void;
}

export interface CommandPaletteProps {
  open: boolean;
  commands: PaletteCommand[];
  placeholder: string;
  onClose: () => void;
}

export function CommandPalette({
  open,
  commands,
  placeholder,
  onClose,
}: CommandPaletteProps) {
  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="palette-backdrop" />
        <Dialog.Content
          className="palette-dialog-content"
          aria-label="Command Palette"
          aria-describedby={undefined}
        >
          <Dialog.Title className="sr-only">Command Palette</Dialog.Title>
          <Command className="palette-modal" loop>
            <div className="palette-input-row">
              <Search size={15} />
              <Command.Input
                autoFocus
                placeholder={placeholder}
                className="palette-cmdk-input"
              />
              <span className="kbd-chip">ESC</span>
            </div>

            <Command.List className="palette-list">
              <Command.Empty className="sidebar-empty" style={{ padding: "14px 12px" }}>
                No matching commands
              </Command.Empty>

              {commands.map((cmd) => (
                <Command.Item
                  key={cmd.id}
                  value={`${cmd.label} ${cmd.hint ?? ""}`}
                  className="palette-item"
                  onSelect={() => {
                    cmd.run();
                    onClose();
                  }}
                >
                  <span>{cmd.label}</span>
                  {cmd.hint && <span className="kbd-chip">{cmd.hint}</span>}
                </Command.Item>
              ))}
            </Command.List>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
