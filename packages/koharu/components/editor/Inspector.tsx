'use client'

import { useMutation } from '@tanstack/react-query'
import type { TFunction } from 'i18next'
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  Brush,
  ChevronDown,
  Eye,
  EyeOff,
  Folder,
  Image as ImageIcon,
  Layers3,
  Lock,
  LockOpen,
  MessageCircle,
  PanelsTopLeft,
  RotateCcw,
  RotateCw,
  Shapes,
  Trash2,
  Type,
} from 'lucide-react'
import { type MouseEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Choice } from '@/components/controls/Choice'
import { ColorWell } from '@/components/controls/ColorWell'
import { CommitTextarea } from '@/components/controls/CommitTextarea'
import { FontPicker } from '@/components/controls/FontPicker'
import { toHex, toRgba } from '@/lib/color'
import {
  expandLayerSelection,
  isBlockLayer,
  isContainer,
  isLockedLayer,
  isTextLayer,
  letteringOf,
  plainText,
  walkLayers,
  type Move,
  type Placed,
} from '@/lib/document'
import { readPage, send, useFonts, usePage, useProject } from '@/lib/queries'
import {
  deleteLayers,
  moveLayers,
  setFit,
  setLocked,
  setSourceText,
  setStyle,
  setText,
  setVisibility,
  updateLayer,
} from '@/lib/scene'
import { useKoharuStore } from '@/lib/store'
import { faceIn, faceOf, usableFontWeights } from '@/lib/styles'
import {
  commands,
  type Align,
  type Bounds,
  type CharKey,
  type CharStyle,
  type Direction,
  type FontFamily,
  type Layer,
  type LayerId,
  type Op,
  type PathFit,
  type Text,
  type TextStyle,
  type Transform,
  type Value,
} from '@koharu/ipc/protocol'
import { Button } from '@koharu/ui/components/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@koharu/ui/components/dropdown-menu'
import { NumberField, NumberFieldGroup, NumberFieldInput } from '@koharu/ui/components/number-field'
import { ScrollArea } from '@koharu/ui/components/scroll-area'
import { Slider } from '@koharu/ui/components/slider'
import { Tooltip, TooltipContent, TooltipTrigger } from '@koharu/ui/components/tooltip'

/** The renderer's last font when no face names one. */
const FALLBACK_FONT = 'Arial'
const BLACK = '#000000'

const FONT_SIZES = [8, 9, 10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 64, 72, 96]
const BORDER_WIDTHS = [1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32]

const CHAR_KEYS: CharKey[] = [
  'family',
  'weight',
  'italic',
  'size',
  'fill',
  'stroke',
  'stroke_width',
  'orientation',
  'emphasis',
]

/** The Properties panel, as Koharu's earlier releases had it: the selected texts' type settings on
 * top, and below them the page's layers, each a row to select, show, lock, reorder, fade, or delete,
 * a text's with its own source and translation to edit. */
export function Inspector() {
  const { t } = useTranslation()
  return (
    <div className='flex min-h-0 flex-1 flex-col bg-[var(--surface-panel)]'>
      <div className='flex h-8 shrink-0 items-center gap-1.5 border-b border-border/80 px-2'>
        <Type className='size-3 text-primary' />
        <h2 className='text-[10px] font-semibold'>{t('inspector.type')}</h2>
      </div>

      <section className='min-w-0 shrink-0 overflow-hidden border-b'>
        <TypeInspector />
      </section>

      <section className='flex min-h-0 flex-1 flex-col'>
        <LayersInspector />
      </section>
    </div>
  )
}

function TypeInspector() {
  const { t } = useTranslation()
  const page = usePage().data
  const selectedIds = useKoharuStore((state) => state.selectedLayers)
  const typing = useKoharuStore((state) => state.typing)
  const styles = useProject().data?.meta.styles
  const availableFonts = useFonts().data
  const targets = useMemo(() => {
    if (!page) return []
    const leaves = expandLayerSelection(page.layers, selectedIds)
    return walkLayers(page.layers)
      .map(({ layer }) => layer)
      .filter((layer) => leaves.includes(layer.id) && (isTextLayer(layer) || isBlockLayer(layer)))
  }, [page, selectedIds])
  // A text turns about the centre of its box, as the canvas's own handle turns it, and point text
  // about its point. Text in a path has no centre to find, and a locked text can't be changed.
  const turnable = useMemo(() => {
    if (!page) return []
    const leaves = expandLayerSelection(page.layers, selectedIds)
    return walkLayers(page.layers).flatMap((place) => {
      const { layer } = place
      if (!leaves.includes(layer.id) || isLockedLayer(place)) return []
      if (!isTextLayer(layer) && !isBlockLayer(layer)) return []
      const text = letteringOf(layer)
      // Point text, made by a click with the Type tool, turns about the point it was clicked at.
      const bounds: Bounds | undefined =
        text?.frame === 'point'
          ? { x: 0, y: 0, width: 0, height: 0 }
          : text && typeof text.frame === 'object'
            ? text.frame.box?.bounds
            : undefined
      return bounds ? [{ layer: layer.id, bounds, transform: text?.transform }] : []
    })
  }, [page, selectedIds])
  const current = targets[0]
  const lettering: Text | null = current ? letteringOf(current) : null
  // What the first text's kernel gives it where its own style sets nothing; a new text being typed
  // has no language yet, which reads as Latin.
  const face = useMemo(
    () => (lettering ? faceOf(lettering, styles) : faceIn('Latn', null, styles)),
    [lettering, styles],
  )
  const defaultFont = face.family ?? FALLBACK_FONT
  const disabled = !current && !typing

  // The newest style asked for shows on the first target until the page is read with it.
  const restyle = useMutation({
    mutationFn: (edit: { layer: LayerId; style: TextStyle; targets: Layer[]; patch: TextStyle }) =>
      setStyle(edit.targets, edit.patch),
    onSettled: readPage,
  })

  // While typing, what the canvas says its selected characters share; otherwise what every
  // character of the selected texts shares.
  const shared = useMemo(
    () => typing ?? sharedChars(targets.flatMap((layer) => letteringOf(layer) ?? [])),
    [typing, targets],
  )
  const drafted =
    current && restyle.isPending && restyle.variables.layer === current.id
      ? restyle.variables.style
      : null
  const style: TextStyle = {
    ...lettering?.style,
    ...drafted,
    chars: { ...shared.chars, ...drafted?.chars },
  }
  const chars = style.chars ?? {}
  const mixed = new Set(shared.mixed.filter((key) => drafted?.chars?.[key] === undefined))

  // A box and a path fit their text alike; point text has no fit.
  const fits = targets.flatMap((layer) => {
    const frame = letteringOf(layer)?.frame
    return typeof frame === 'object' ? [(frame.box ?? frame.path)?.fit] : []
  })
  const fitted = fits.length > 0
  const autoFit = fitted && fits.every((fit) => fit === 'best')
  // Frames that don't share Auto share no size.
  const mixedFit = !autoFit && fits.includes('best')

  /** Merges `patch` into each target's style, shown at once on the first. */
  const apply = (patch: TextStyle) => {
    if (!current) return
    restyle.mutate({
      layer: current.id,
      style: { ...style, ...patch, chars: { ...chars, ...patch.chars } },
      targets,
      patch,
    })
  }

  /** A character setting: while typing, the canvas styles the selected characters, or holds it for
   * the next ones typed at a caret; otherwise every character of each target takes it. */
  const applyChars = (patch: CharStyle) => {
    if (!typing) return apply({ chars: patch })
    // A mark can't unset a value, so no border on some characters is a border no wide.
    const marked = patch.stroke === null ? { ...patch, stroke: undefined, stroke_width: 0 } : patch
    send(commands.styleTyping, marked)
  }

  /** Merges `patch` into each target's lettering: a text's own values, a block's translation's. */
  const update = (patch: { [key in string]: Value }) => {
    for (const layer of targets) {
      send(updateLayer, layer.id, isBlockLayer(layer) ? { translation: patch } : patch)
    }
  }

  const families = useMemo(() => {
    const available = availableFonts ?? []
    return available.some((family) => sameFont(family.name, defaultFont))
      ? available
      : [...available, placeholderFamily(defaultFont)]
  }, [availableFonts, defaultFont])
  const family = mixed.has('family') ? '' : (chars.family ?? defaultFont)
  const selectedFamily = families.find((candidate) => sameFont(candidate.name, family))
  const weight = chars.weight ?? face.weight ?? 400
  const weights = usableFontWeights(selectedFamily)
  const italic = Boolean(chars.italic ?? face.italic)
  const size = mixed.has('size') || mixedFit ? null : Math.round((chars.size ?? 24) * 100) / 100
  const strokeWidth = chars.stroke_width ?? 0
  const stroke = chars.stroke ?? null
  const strokeEnabled = stroke !== null && stroke[3] > 0 && strokeWidth > 0
  const direction: Direction = lettering?.direction ?? 'horizontal'
  const align: Align = style.align ?? (direction === 'vertical' ? 'start' : 'center')
  const vertical = direction === 'vertical'

  return (
    <div className='min-w-0 p-2' data-testid='type-inspector' aria-disabled={disabled}>
      <div className='grid min-w-0 gap-1.5'>
        <div className='grid min-w-0 grid-cols-[minmax(0,1fr)_2.5rem] gap-1.5'>
          <InspectorField label={t('inspector.font')}>
            <FontPicker
              value={family}
              families={families}
              disabled={disabled}
              size='sm'
              onChange={(next) => applyChars({ family: next })}
            />
          </InspectorField>
          <InspectorField label={t('properties.color')}>
            <ColorWell
              label={t('inspector.textColor')}
              size='sm'
              disabled={disabled}
              value={mixed.has('fill') ? '' : chars.fill ? toHex(chars.fill) : BLACK}
              onChange={(color) => color && applyChars({ fill: toRgba(color) })}
            />
          </InspectorField>
        </div>

        <div className='grid min-w-0 grid-cols-[minmax(0,1fr)_4.25rem_4.75rem] gap-1.5'>
          <InspectorField label={t('properties.size')}>
            <PresetField
              name='font-size'
              testId='type-size'
              value={size}
              min={0.5}
              // Photoshop's largest type size.
              max={1296}
              presets={FONT_SIZES}
              disabled={disabled}
              label={t('inspector.fontSize')}
              menuLabel={t('inspector.chooseFontSize')}
              auto={{
                label: t('inspector.auto'),
                active: autoFit,
                available: fitted,
                onPick: () => send(setFit, targets, 'best'),
              }}
              onChange={(next) => {
                applyChars({ size: next })
                // A typed size is the size the text draws at, so a frame that shrinks or grows
                // its text stops fitting it; a growing box keeps the size.
                if (fitted) send(setFit, targets, 'none')
              }}
            />
          </InspectorField>
          <InspectorField label={t('properties.weight')}>
            <Choice
              size='sm'
              disabled={disabled}
              value={mixed.has('weight') ? '' : String(nearestFontWeight(weights, weight))}
              choices={Object.fromEntries(weights.map((value) => [value, String(value)]))}
              label={t('inspector.fontWeight')}
              className='w-full min-w-0'
              onChange={(next) => applyChars({ weight: Number(next) })}
            />
          </InspectorField>
          <InspectorField label={t('properties.style')}>
            <Choice
              size='sm'
              disabled={disabled}
              value={mixed.has('italic') ? '' : italic ? 'italic' : 'normal'}
              choices={{
                normal: t('properties.normal'),
                italic: t('inspector.fontStyles.italic'),
              }}
              label={t('properties.style')}
              className='w-full min-w-0'
              onChange={(next) => applyChars({ italic: next === 'italic' })}
            />
          </InspectorField>
        </div>

        <div className='grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(6.5rem,1fr)] gap-1.5'>
          <InspectorField label={t('inspector.alignment')}>
            <div className='grid h-6 grid-cols-3 rounded-md border border-input bg-background p-px'>
              {(
                [
                  [
                    'start',
                    AlignLeft,
                    vertical ? t('inspector.alignTop') : t('inspector.alignLeft'),
                  ],
                  [
                    'center',
                    AlignCenter,
                    vertical ? t('inspector.alignMiddle') : t('inspector.alignCenter'),
                  ],
                  [
                    'end',
                    AlignRight,
                    vertical ? t('inspector.alignBottom') : t('inspector.alignRight'),
                  ],
                ] as const
              ).map(([value, Icon, label]) => (
                <button
                  key={value}
                  type='button'
                  aria-label={label}
                  aria-pressed={align === value}
                  disabled={disabled || !current}
                  data-active={align === value}
                  className='grid place-items-center rounded-[4px] text-muted-foreground hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40 data-[active=true]:bg-primary data-[active=true]:text-primary-foreground data-[active=true]:hover:bg-primary/90'
                  onClick={() => apply({ align: value })}
                >
                  <Icon className='size-3' />
                </button>
              ))}
            </div>
          </InspectorField>
          <InspectorField label={t('properties.direction')}>
            <Choice
              size='sm'
              disabled={disabled || !current}
              value={direction}
              choices={{
                horizontal: t('inspector.horizontal'),
                vertical: t('inspector.vertical'),
              }}
              label={t('inspector.textDirection')}
              className='w-full'
              onChange={(next) => update({ direction: next })}
            />
          </InspectorField>
        </div>

        <InspectorField label={t('properties.rotate')}>
          <div className='grid h-6 grid-cols-3 rounded-md border border-input bg-background p-px'>
            {(
              [
                [-90, RotateCcw, t('properties.rotateLeft'), '-90°'],
                [0, Type, t('properties.rotateStraight'), '0°'],
                [90, RotateCw, t('properties.rotateRight'), '90°'],
              ] as const
            ).map(([angle, Icon, label, text]) => (
              <button
                key={angle}
                type='button'
                aria-label={label}
                title={label}
                disabled={Boolean(typing) || turnable.length === 0}
                className='flex items-center justify-center gap-1 rounded-[4px] text-[10px] text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40'
                onClick={() => send(turnTexts, turnable, angle)}
              >
                <Icon className='size-3' />
                {text}
              </button>
            ))}
          </div>
        </InspectorField>

        <div className='grid min-w-0 grid-cols-[2.75rem_minmax(5.5rem,1fr)] items-end gap-1.5'>
          <InspectorField label={t('inspector.border')}>
            <ColorWell
              label={t('inspector.borderColor')}
              size='sm'
              disabled={disabled}
              allowTransparent
              value={strokeEnabled && stroke ? toHex(stroke) : null}
              onChange={(color) =>
                applyChars(
                  color === null
                    ? { stroke: null }
                    : { stroke: toRgba(color), stroke_width: strokeWidth > 0 ? strokeWidth : 1.5 },
                )
              }
            />
          </InspectorField>
          <InspectorField label={t('properties.width')}>
            <PresetField
              name='border-width'
              value={strokeWidth > 0 ? strokeWidth : 1.5}
              min={0.5}
              max={32}
              presets={BORDER_WIDTHS}
              disabled={disabled}
              label={t('inspector.borderWidth')}
              menuLabel={t('inspector.chooseBorderWidth')}
              onChange={(next) =>
                applyChars({ stroke_width: next, stroke: stroke ?? toRgba('#FFFFFF') })
              }
            />
          </InspectorField>
        </div>
      </div>
    </div>
  )
}

/** Turns each text to `angle` degrees, clockwise from upright, about the centre of its box, as one
 * undo step. Where the text stands now is read from its transform, so one that drifted a few
 * degrees from straight lands on the angle exactly, and a text already there is left as it is.
 * `transform_layer` composes the turn with the text's own transform. */
function turnTexts(
  texts: { layer: LayerId; bounds: Bounds; transform?: Transform }[],
  angle: number,
): Promise<unknown> {
  const target = (angle * Math.PI) / 180
  const ops = texts.flatMap(({ layer, bounds, transform }): Op[] => {
    const [[a, b, c], [d, e, f]] = transform ?? [
      [1, 0, 0],
      [0, 1, 0],
    ]
    const x = bounds.x + bounds.width / 2
    const y = bounds.y + bounds.height / 2
    // Where the box's centre is on the page.
    const cx = a * x + b * y + c
    const cy = d * x + e * y + f
    // The page's y runs down, so a positive turn is clockwise. The text's own turn is its first
    // column's, and it is already there when what's left is rounding.
    const delta = target - Math.atan2(d, a)
    if (Math.abs(Math.sin(delta)) < 1e-9 && Math.cos(delta) > 0) return []
    const cos = Math.cos(delta)
    const sin = Math.sin(delta)
    return [
      {
        op: 'transform_layer',
        layer,
        transform: [
          [cos, -sin, cx - cos * cx + sin * cy],
          [sin, cos, cy - sin * cx - cos * cy],
        ],
      },
    ]
  })
  return ops.length > 0 ? commands.edit({ label: 'rotate_text', ops }) : Promise.resolve()
}

/** What every character of `texts` shares, each span's marks over its text's style, and the values
 * they don't, which it leaves empty. */
function sharedChars(texts: Text[]): { chars: CharStyle; mixed: CharKey[] } {
  const styles: CharStyle[] = texts.flatMap((text) => {
    const base = text.style?.chars ?? {}
    const spans = text.content?.length ? text.content : [{ insert: '' }]
    return spans.map((span) => ({
      ...base,
      ...Object.fromEntries(
        Object.entries(span.attributes ?? {}).filter(([, value]) => value != null),
      ),
    }))
  })
  const [first, ...rest] = styles
  if (!first) return { chars: {}, mixed: [] }
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
  const mixed = CHAR_KEYS.filter((key) => rest.some((style) => !same(style[key], first[key])))
  const chars: CharStyle = { ...first }
  for (const key of mixed) delete chars[key]
  return { chars, mixed }
}

/** A family the font list hasn't loaded, so the default still shows. */
function placeholderFamily(name: string): FontFamily {
  return {
    name,
    faces: [{ post_script_name: name, weight: 400, weight_range: null, italic: false }],
  }
}

function nearestFontWeight(weights: number[], target: number): number {
  return weights.reduce(
    (nearest, weight) =>
      Math.abs(weight - target) < Math.abs(nearest - target) ? weight : nearest,
    weights[0] ?? target,
  )
}

function sameFont(left: string, right: string): boolean {
  const normalize = (value: string) =>
    value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
  return normalize(left) === normalize(right)
}

/** A menu item that picks a value: the chosen one shows as a select's chosen item does. */
const item =
  'min-h-6 py-0.5 pr-2 text-[10px] tabular-nums data-checked:bg-accent data-checked:text-accent-foreground [&>[data-slot=dropdown-menu-radio-item-indicator]]:hidden'

/** A number typed in, in half steps, or picked from `presets` behind the arrow beside it. A typed
 * number applies on Enter or on leaving the field, and one outside `min` to `max` goes back.
 * `auto` is a choice above the presets that the field shows by its label. */
function PresetField({
  name,
  value,
  min,
  max,
  presets,
  label,
  menuLabel,
  auto,
  testId,
  disabled,
  onChange,
}: {
  name: string
  /** `null` when the selection doesn't share one. */
  value: number | null
  min: number
  max: number
  presets: number[]
  label: string
  menuLabel: string
  auto?: { label: string; active: boolean; available: boolean; onPick: () => void }
  testId?: string
  disabled?: boolean
  onChange: (value: number) => void
}) {
  const id = useId()
  const field = useRef<HTMLDivElement>(null)
  const shown = auto?.active ? null : value
  const [draft, setDraft] = useState<number | null>(shown)

  useEffect(() => {
    setDraft(shown)
  }, [shown])

  const pick = (choice: string) => {
    if (choice === 'auto') {
      setDraft(null)
      auto?.onPick()
      return
    }
    const preset = Number(choice)
    setDraft(preset)
    onChange(preset)
  }

  const commit = (next: number | null) => {
    if (next !== null && next >= min && next <= max) onChange(next)
    else setDraft(shown)
  }

  return (
    <NumberField
      id={id}
      name={name}
      className='min-w-0'
      disabled={disabled}
      value={draft}
      min={min}
      max={max}
      step={0.5}
      onValueChange={setDraft}
      onValueCommitted={commit}
    >
      <NumberFieldGroup ref={field}>
        <NumberFieldInput
          data-testid={testId}
          aria-label={label}
          placeholder={auto?.active ? auto.label : undefined}
          className='px-2 text-left text-ellipsis'
        />
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={disabled}
            aria-label={menuLabel}
            className='grid size-6 shrink-0 place-items-center border-l border-input text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:bg-muted focus-visible:text-foreground disabled:pointer-events-none disabled:opacity-40'
          >
            <ChevronDown className='size-3' />
          </DropdownMenuTrigger>
          <DropdownMenuContent anchor={field} align='start' className='min-w-fit'>
            <ScrollArea viewportClassName='max-h-60'>
              <DropdownMenuRadioGroup
                value={auto?.active ? 'auto' : String(value)}
                onValueChange={pick}
              >
                {auto?.available && (
                  <DropdownMenuRadioItem value='auto' className={item}>
                    {auto.label}
                  </DropdownMenuRadioItem>
                )}
                {presets.map((preset) => (
                  <DropdownMenuRadioItem key={preset} value={String(preset)} className={item}>
                    {preset}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </ScrollArea>
          </DropdownMenuContent>
        </DropdownMenu>
      </NumberFieldGroup>
    </NumberField>
  )
}

/** The page's layers topmost first, as the Layers list shows them, each with its depth: the scene
 * draws the last of a container's children on top. */
function displayedLayers(
  layers: Layer[],
  ancestors: Layer[] = [],
): { placed: Placed; depth: number }[] {
  return layers.toReversed().flatMap((layer) => [
    { placed: { layer, ancestors }, depth: ancestors.length },
    ...displayedLayers(layer.children ?? [], [...ancestors, layer]),
  ])
}

function LayersInspector() {
  const { t } = useTranslation()
  const page = usePage().data
  const selected = useKoharuStore((state) => state.selectedLayers)
  const selectLayers = useKoharuStore((state) => state.selectLayers)
  const [expandedLayer, setExpandedLayer] = useState<LayerId | null>(
    selected.length === 1 ? (selected[0] ?? null) : null,
  )
  const anchor = useRef<LayerId | null>(null)

  useEffect(() => {
    setExpandedLayer(selected.length === 1 ? (selected[0] ?? null) : null)
  }, [selected])

  const rows = useMemo(() => (page ? displayedLayers(page.layers) : []), [page])

  const reorder = useMutation({ mutationFn: (moves: Move[]) => moveLayers(moves) })
  const removal = useMutation({
    mutationFn: (layer: LayerId) => deleteLayers([layer]),
    onSuccess: (_, layer) => {
      selectLayers(useKoharuStore.getState().selectedLayers.filter((id) => id !== layer))
      setExpandedLayer((current) => (current === layer ? null : current))
    },
  })

  if (!page) return <EmptyInspector>{t('inspector.selectPage')}</EmptyInspector>

  /** Moves a row up or down the list, which is the other way round in the scene's order. */
  const move = ({ layer, ancestors }: Placed, displayDelta: number) => {
    if (reorder.isPending) return
    const parent = ancestors.at(-1)
    const siblings = parent ? (parent.children ?? []) : page.layers
    const at = siblings.findIndex((candidate) => candidate.id === layer.id)
    const index = at - displayDelta
    if (at < 0 || index < 0 || index >= siblings.length) return
    reorder.mutate([{ layer: layer.id, parent: parent?.id ?? null, index }])
  }

  // Modifier semantics mirror the page rail: ctrl/meta toggles, shift selects a display range.
  const selectLayer = (layer: LayerId, additive: boolean, range: boolean) => {
    if (!additive && !range) {
      anchor.current = layer
      if (selected.length === 1 && selected[0] === layer) {
        setExpandedLayer((current) => (current === layer ? null : layer))
        return
      }
      selectLayers([layer])
      setExpandedLayer(layer)
      return
    }
    const order = rows.map(({ placed }) => placed.layer.id)
    const anchorIndex = anchor.current ? order.indexOf(anchor.current) : -1
    if (range && anchorIndex >= 0) {
      const targetIndex = order.indexOf(layer)
      const span = rows
        .slice(Math.min(anchorIndex, targetIndex), Math.max(anchorIndex, targetIndex) + 1)
        .filter(({ placed }) => !isLockedLayer(placed))
        .map(({ placed }) => placed.layer.id)
      selectLayers(additive ? [...selected, ...span] : span)
      return
    }
    anchor.current = layer
    if (!additive) {
      selectLayers([layer])
      return
    }
    selectLayers(
      selected.includes(layer)
        ? selected.filter((selectedLayer) => selectedLayer !== layer)
        : [...selected, layer],
    )
  }

  return (
    <div className='flex min-h-0 flex-1 flex-col'>
      <header className='flex h-8 shrink-0 items-center gap-1.5 border-b border-border/80 px-2'>
        <Layers3 className='size-3 text-primary' />
        <h2 className='text-[10px] font-semibold'>{t('layers.title')}</h2>
        <span className='text-[9px] text-muted-foreground tabular-nums'>
          {rows.filter(({ placed }) => !isContainer(placed.layer)).length}
        </span>
      </header>

      <ScrollArea className='min-h-0 flex-1'>
        <div className='py-0.5'>
          {rows.map(({ placed, depth }, index) => {
            const { layer, ancestors } = placed
            const locked = isLockedLayer(placed)
            const parent = ancestors.at(-1)
            const siblings = parent ? (parent.children ?? []) : page.layers
            const position = siblings.findIndex((candidate) => candidate.id === layer.id)
            return (
              <LayerRow
                key={layer.id}
                layer={layer}
                index={index}
                depth={depth}
                selected={selected.includes(layer.id)}
                expanded={!locked && expandedLayer === layer.id}
                locked={locked}
                onSelect={(event) =>
                  selectLayer(layer.id, event.ctrlKey || event.metaKey, event.shiftKey)
                }
                onToggle={() => send(setVisibility, [layer.id], !layer.visible, null)}
                onLock={() => send(setLocked, [layer.id], !layer.locked)}
                onMove={(delta) => move(placed, delta)}
                canMoveUp={!locked && position >= 0 && position < siblings.length - 1}
                canMoveDown={!locked && position > 0}
                reordering={reorder.isPending}
                onDelete={isContainer(layer) ? undefined : () => removal.mutate(layer.id)}
              />
            )
          })}
          {rows.length === 0 && <EmptyInspector>{t('layers.empty')}</EmptyInspector>}
        </div>
      </ScrollArea>
    </div>
  )
}

function LayerRow({
  layer,
  index,
  depth,
  selected,
  expanded,
  locked,
  onSelect,
  onToggle,
  onLock,
  onMove,
  canMoveUp,
  canMoveDown,
  reordering,
  onDelete,
}: {
  layer: Layer
  index: number
  depth: number
  selected: boolean
  expanded: boolean
  locked: boolean
  onSelect: (event: MouseEvent<HTMLButtonElement>) => void
  onToggle: () => void
  onLock: () => void
  onMove: (delta: number) => void
  canMoveUp: boolean
  canMoveDown: boolean
  reordering: boolean
  onDelete?: () => void
}) {
  const { t } = useTranslation()
  const name = localizedLayerName(layer, index, t)
  const detail = t(`layers.kinds.${layer.kind}`)
  const Icon = layerIcon(layer)
  return (
    <div className='group min-w-0 px-1 py-px' style={{ paddingLeft: `${depth * 10 + 4}px` }}>
      <div
        data-selected={selected}
        data-expanded={expanded}
        className='min-w-0 overflow-hidden rounded-lg transition-colors duration-150 data-[selected=true]:bg-accent motion-reduce:transition-none'
      >
        <div className='relative flex min-w-0 items-center gap-0.5'>
          <button
            type='button'
            aria-label={t('layers.edit', { name })}
            aria-expanded={locked ? undefined : expanded}
            disabled={locked}
            className='flex min-w-0 flex-1 items-center gap-1.5 rounded-lg px-1.5 py-1 text-left hover:bg-foreground/[0.05] focus-visible:ring-2 focus-visible:ring-ring/25'
            onClick={onSelect}
          >
            <Icon className='size-3.5 shrink-0 text-muted-foreground' />
            <span className='min-w-0 flex-1'>
              <span className='block truncate text-[11px] font-medium'>{name}</span>
              <span className='block truncate text-[9px] leading-3 text-muted-foreground capitalize'>
                {detail}
              </span>
            </span>
          </button>
          {!locked && (
            <div
              className={`pointer-events-none absolute top-1/2 z-10 flex -translate-y-1/2 rounded-md bg-background/80 p-0.5 opacity-0 shadow-sm ring-1 ring-border/40 backdrop-blur-md transition-opacity duration-150 group-hover:pointer-events-auto group-hover:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100 motion-reduce:transition-none ${expanded ? 'right-14' : 'right-[5.25rem]'}`}
            >
              <button
                type='button'
                aria-label={t('properties.moveUp', { name })}
                disabled={reordering || !canMoveUp}
                className='grid size-5 place-items-center rounded-sm text-muted-foreground hover:bg-foreground/[0.07] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/25 disabled:pointer-events-none disabled:opacity-30'
                onClick={() => onMove(-1)}
              >
                <ArrowUp className='size-3' />
              </button>
              <button
                type='button'
                aria-label={t('properties.moveDown', { name })}
                disabled={reordering || !canMoveDown}
                className='grid size-5 place-items-center rounded-sm text-muted-foreground hover:bg-foreground/[0.07] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/25 disabled:pointer-events-none disabled:opacity-30'
                onClick={() => onMove(1)}
              >
                <ArrowDown className='size-3' />
              </button>
            </div>
          )}
          {!expanded && (
            <span className='w-7 shrink-0 text-right text-[9px] text-muted-foreground tabular-nums'>
              {Math.round(layer.opacity * 100)}%
            </span>
          )}
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type='button'
                  aria-label={
                    layer.locked ? t('layers.unlock', { name }) : t('layers.lock', { name })
                  }
                  aria-pressed={layer.locked}
                  className='grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/25'
                  onClick={onLock}
                />
              }
            >
              {layer.locked ? (
                <Lock className='size-3.5' />
              ) : (
                <LockOpen className='size-3.5 opacity-40' />
              )}
            </TooltipTrigger>
            <TooltipContent side='left'>
              {layer.locked ? t('layers.locked') : t('layers.unlocked')}
            </TooltipContent>
          </Tooltip>
          <button
            type='button'
            aria-label={layer.visible ? t('layers.hide', { name }) : t('layers.show', { name })}
            disabled={locked}
            className='grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/25 disabled:pointer-events-none disabled:opacity-40'
            onClick={onToggle}
          >
            {layer.visible ? <Eye className='size-3.5' /> : <EyeOff className='size-3.5' />}
          </button>
        </div>
        {expanded && (
          <div className='animate-in duration-150 fade-in slide-in-from-top-1 motion-reduce:animate-none'>
            <LayerEditor layer={layer} onDelete={onDelete} />
          </div>
        )}
      </div>
    </div>
  )
}

function LayerEditor({ layer, onDelete }: { layer: Layer; onDelete?: () => void }) {
  const { t } = useTranslation()
  const name = localizedLayerName(layer, 0, t)
  const [opacity, setOpacity] = useState(layer.opacity * 100)

  useEffect(() => {
    setOpacity(layer.opacity * 100)
  }, [layer.id, layer.opacity])

  const fade = useMutation({
    mutationFn: (next: number) => setVisibility([layer.id], null, next / 100),
    onError: () => setOpacity(layer.opacity * 100),
  })

  const block = isBlockLayer(layer) ? layer : null
  const lettering = letteringOf(layer)
  const frame = lettering?.frame
  const framed = typeof frame === 'object' ? (frame.box ?? frame.path) : undefined
  const fit = framed?.fit
  const frameKind = frame === 'point' ? 'point' : frame ? (frame.box ? 'box' : 'path') : null

  return (
    <div className='grid min-w-0 gap-1.5 px-1.5 pt-0.5 pb-1.5'>
      <div className='flex min-w-0 items-center gap-1.5'>
        <span className='shrink-0 text-[8px] font-medium text-muted-foreground uppercase'>
          {t('inspector.opacity')}
        </span>
        <div className='flex min-w-0 flex-1 items-center gap-1.5'>
          <Slider
            aria-label={t('layers.opacityLabel', { name })}
            min={0}
            max={100}
            step={1}
            value={opacity}
            className='[&_[data-slot=slider-thumb]]:size-2'
            onValueChange={setOpacity}
            onValueCommitted={(next) => fade.mutate(next)}
          />
          <span className='w-7 shrink-0 text-right text-[8px] text-muted-foreground tabular-nums'>
            {Math.round(opacity)}%
          </span>
        </div>
        {onDelete && (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type='button'
                  variant='ghost'
                  size='icon-xs'
                  aria-label={t('layers.delete', { name })}
                  className='size-5 rounded-md text-muted-foreground hover:text-foreground'
                  onClick={onDelete}
                />
              }
            >
              <Trash2 className='size-3' />
            </TooltipTrigger>
            <TooltipContent side='left'>{t('layers.delete', { name })}</TooltipContent>
          </Tooltip>
        )}
      </div>
      {lettering && frameKind && (
        <div className='flex h-5 min-w-0 items-center gap-1.5'>
          <span className='text-[8px] font-medium text-muted-foreground uppercase'>
            {t('properties.placement')}
          </span>
          <span className='rounded-md bg-foreground/[0.055] px-1.5 py-0.5 text-[9px] leading-none text-foreground/75'>
            {t(`properties.frames.${frameKind}`)}
          </span>
          {framed && (
            <Choice
              size='sm'
              value={fit === 'best' || fit === 'shrink' || fit === 'none' ? fit : ''}
              choices={{
                best: t('properties.fits.best'),
                shrink: t('properties.fits.shrink'),
                none: t('properties.fits.none'),
              }}
              label={t('properties.fit')}
              className='ml-auto h-5 w-28'
              onChange={(next: PathFit) => send(setFit, [layer], next)}
            />
          )}
        </div>
      )}
      {block && (
        <>
          <InspectorField label={t('inspector.source')}>
            <CommitTextarea
              data-testid={`edit-source-${layer.id}`}
              aria-label={t('layers.sourceLabel', { name })}
              wrap='soft'
              className='max-h-14 min-h-8 w-full max-w-full min-w-0 resize-y overflow-y-auto rounded-md bg-background px-1.5 py-1 text-[12px] leading-4 md:text-[12px]'
              value={plainText(block.source)}
              onCommit={(text) => send(setSourceText, layer.id, text)}
            />
          </InspectorField>
          <InspectorField label={t('inspector.translation')}>
            <CommitTextarea
              data-testid={`edit-translation-${layer.id}`}
              aria-label={t('layers.translationLabel', { name })}
              wrap='soft'
              className='max-h-16 min-h-9 w-full max-w-full min-w-0 resize-y overflow-y-auto rounded-md border-primary/25 bg-background px-1.5 py-1 text-[12px] leading-4 md:text-[12px]'
              value={plainText(block.translation)}
              onCommit={(text) => send(setText, layer.id, text)}
            />
          </InspectorField>
        </>
      )}
      {isTextLayer(layer) && (
        <InspectorField label={t('inspector.text')}>
          <CommitTextarea
            data-testid={`edit-text-${layer.id}`}
            aria-label={t('layers.textLabel', { name })}
            wrap='soft'
            className='max-h-16 min-h-9 w-full max-w-full min-w-0 resize-y overflow-y-auto rounded-md border-primary/25 bg-background px-1.5 py-1 text-[12px] leading-4 md:text-[12px]'
            value={plainText(layer)}
            onCommit={(text) => send(setText, layer.id, text)}
          />
        </InspectorField>
      )}
    </div>
  )
}

function InspectorField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className='grid min-w-0 gap-0.5'>
      <span className='text-[8px] font-medium tracking-[0.06em] text-muted-foreground uppercase'>
        {label}
      </span>
      {children}
    </div>
  )
}

function EmptyInspector({ children }: { children: ReactNode }) {
  return (
    <div className='px-4 py-8 text-center text-[10px] leading-4 text-muted-foreground'>
      {children}
    </div>
  )
}

function layerIcon(layer: Layer): typeof Type {
  switch (layer.kind) {
    case 'group':
      return Folder
    case 'raster':
      return Brush
    case 'text':
    case 'block':
      return Type
    case 'panel':
      return PanelsTopLeft
    case 'balloon':
      return MessageCircle
    case 'shape':
      return Shapes
    case 'mask':
      return Layers3
    default:
      return ImageIcon
  }
}

function localizedLayerName(layer: Layer, index: number, t: TFunction): string {
  if (layer.name) return layer.name
  if (isTextLayer(layer))
    return plainText(layer).trim() || t('layers.textName', { index: index + 1 })
  if (isBlockLayer(layer)) {
    return (
      plainText(layer.translation).trim() ||
      plainText(layer.source).trim() ||
      t('layers.textName', { index: index + 1 })
    )
  }
  return t(`layers.kinds.${layer.kind}`)
}
