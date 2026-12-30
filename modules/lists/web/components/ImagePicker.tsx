import { ImageChooser } from "@cortex/core/images";
import { Popover } from "./Popover";

/** Core's image chooser in a popover, for an image cell or a gallery cover. */
export function ImagePicker({
  anchor,
  current,
  onPick,
  onClear,
  onClose,
}: {
  anchor: HTMLElement | null | { readonly current: HTMLElement | null };
  /** The current picture, for the Remove action. */
  current?: string | null;
  onPick: (ref: string) => void;
  onClear?: () => void;
  onClose: () => void;
}) {
  return (
    <Popover anchor={anchor} onClose={onClose} className="ls-imgpop" aria-label="Choose an image">
      <ImageChooser
        onPick={([ref]) => {
          onPick(ref);
          onClose();
        }}
        onClear={
          current && onClear
            ? () => {
                onClear();
                onClose();
              }
            : undefined
        }
      />
    </Popover>
  );
}
