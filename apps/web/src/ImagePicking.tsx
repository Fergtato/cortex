import { lazy, Suspense, useEffect, useState } from "react";
import { provideImagePicker, type PickImageOptions } from "@cortex/core";

const Host = lazy(() => import("@cortex/core/images/host"));

/** Answers `pickImage()` from any app with the shared dialog. */
export function ImagePicking() {
  const [ask, setAsk] = useState<{ opts: PickImageOptions; done: (refs: string[]) => void } | null>(null);
  useEffect(
    () =>
      provideImagePicker(
        (opts) =>
          new Promise((done) => {
            setAsk((was) => {
              was?.done([]);
              return { opts, done };
            });
          }),
      ),
    [],
  );
  if (!ask) return null;
  return (
    <Suspense fallback={null}>
      <Host
        opts={ask.opts}
        onDone={(refs) => {
          setAsk(null);
          ask.done(refs);
        }}
      />
    </Suspense>
  );
}
