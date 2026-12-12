// @env browser
import { ImageOffIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState, type JSX } from "react";

import {
  Attachment,
  AttachmentGroup,
  AttachmentMedia,
  AttachmentTitle,
} from "@renderer/components/ui/attachment";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@renderer/components/ui/dialog";
import { IconButton } from "@renderer/components/ui/icon-button";
import { t, useLocale } from "@renderer/lib/i18n";
import type {
  ImageAttachment,
  SessionImageReference,
  SessionImageThumbnail,
} from "@shared/contract";

function ImageItem({
  image,
  location,
  remove,
}: {
  image: ImageAttachment | SessionImageReference;
  location?: string;
  remove?: () => void;
}): JSX.Element {
  const locale = useLocale();
  const target = useRef<HTMLDivElement>(null);
  const [previewing, setPreviewing] = useState(false);
  const [visible, setVisible] = useState(false);
  const [thumbnail, setThumbnail] = useState<{
    sessionId: string;
    digest: string;
    result: SessionImageThumbnail | null;
  }>();
  const [original, setOriginal] = useState<{
    sessionId: string;
    digest: string;
    data: string | null;
  }>();
  const { name, mimeType } = image;
  const digest = "digest" in image ? image.digest : undefined;
  const sessionId = "sessionId" in image ? image.sessionId : undefined;
  const active = visible || previewing;
  const current =
    thumbnail?.sessionId === sessionId && thumbnail?.digest === digest
      ? thumbnail?.result
      : undefined;
  const inline = "data" in image ? image.data : undefined;
  const data = inline ?? (current === null ? null : current?.data);
  const requestOriginal = previewing && current !== undefined && !current?.original;
  const preview =
    inline ??
    (current?.original
      ? current.data
      : original?.sessionId === sessionId && original?.digest === digest
        ? original?.data
        : undefined);

  useEffect(() => {
    if (!sessionId || !digest || !target.current) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        setVisible(entry.isIntersecting);
        if (!entry.isIntersecting && !previewing) setThumbnail(undefined);
      },
      { rootMargin: "300px 0px" },
    );
    observer.observe(target.current);
    return () => observer.disconnect();
  }, [sessionId, digest, previewing]);

  useEffect(() => {
    if (!active || !sessionId || !digest) return;
    let cancelled = false;
    void window.pi
      .sessionReadThumbnail(sessionId, digest)
      .catch(() => null)
      .then((result) => {
        if (!cancelled) setThumbnail({ sessionId, digest, result });
      });
    return () => {
      cancelled = true;
    };
  }, [active, sessionId, digest]);

  useEffect(() => {
    if (!requestOriginal || !sessionId || !digest) return;
    let cancelled = false;
    void window.pi
      .sessionReadImage(sessionId, digest)
      .catch(() => null)
      .then((result) => {
        if (!cancelled) setOriginal({ sessionId, digest, data: result });
      });
    return () => {
      cancelled = true;
    };
  }, [requestOriginal, sessionId, digest]);

  const prefix = "data:" + mimeType + ";base64,";
  return (
    <Dialog
      onOpenChangeComplete={(next) => {
        // Offscreen thumbnails can also supply the preview until the exit animation finishes.
        setPreviewing(next);
        if (!next) setOriginal(undefined);
      }}
    >
      <Attachment ref={target} className="w-18" data-transcript-part={location}>
        <AttachmentMedia aria-busy={data === undefined}>
          {data ? (
            <img alt="" src={prefix + data} draggable={false} className="size-full object-cover" />
          ) : (
            data === null && (
              <ImageOffIcon aria-hidden="true" className="size-4 text-muted-foreground" />
            )
          )}
        </AttachmentMedia>
        <AttachmentTitle title={name}>{name}</AttachmentTitle>
        <DialogTrigger
          render={
            <button
              type="button"
              className="absolute inset-0 cursor-pointer rounded-xl outline-none"
              aria-label={t("查看图片 {0}", locale, [name])}
            />
          }
        />
        {remove && (
          <IconButton
            size="icon-xs"
            variant="secondary"
            className="absolute inset-e-1 inset-bs-1 shadow-sm"
            label={t("移除图片 {0}", locale, [name])}
            onClick={remove}
          >
            <XIcon aria-hidden="true" />
          </IconButton>
        )}
      </Attachment>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] gap-3 sm:max-w-3xl"
        closeLabel={t("关闭", locale)}
      >
        <DialogTitle className="truncate pe-9 text-sm leading-6">{name}</DialogTitle>
        {preview ? (
          <img
            data-image-preview
            alt={name}
            src={prefix + preview}
            className="max-h-[calc(100dvh-7rem)] max-w-full justify-self-center rounded-lg object-contain"
          />
        ) : (
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {preview === null ? t("图片无法显示", locale) : t("正在读取图片…", locale)}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function ImageAttachments({
  images,
  locations,
  className,
  remove,
}: {
  images: readonly (ImageAttachment | SessionImageReference)[];
  locations?: readonly string[];
  className?: string;
  remove?(index: number): void;
}): JSX.Element | null {
  const locale = useLocale();
  if (!images.length) return null;
  return (
    <AttachmentGroup aria-label={t("图片附件", locale)} className={className}>
      {images.map((image, index) => {
        const location = locations?.[index];
        return (
          <ImageItem
            key={location ?? `${index}/${image.name}`}
            image={image}
            location={location}
            remove={remove && (() => remove(index))}
          />
        );
      })}
    </AttachmentGroup>
  );
}
