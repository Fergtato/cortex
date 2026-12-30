import { Modal } from "hexium";
import type { PickImageOptions } from "../files";
import { ImageChooser } from "./ImageChooser";

/** The dialog behind `pickImage()`. The shell renders it (a lazy chunk) while something is being picked. */
export default function ImagePickerHost({ opts, onDone }: { opts: PickImageOptions; onDone: (refs: string[]) => void }) {
  return (
    <Modal open onClose={() => onDone([])} title={opts.multiple ? "Add images" : "Choose an image"} size="md">
      <ImageChooser
        {...opts}
        onPick={onDone}
        onFiles={
          opts.onFiles &&
          ((files) => {
            opts.onFiles!(files);
            onDone([]);
          })
        }
      />
    </Modal>
  );
}
