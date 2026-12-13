'use client'

import { Bot, SlidersHorizontal } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { AgentPanel } from '@/components/editor/AgentPanel'
import { Inspector } from '@/components/editor/Inspector'
import { useKoharuStore, type Panel } from '@/lib/store'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@koharu/ui/components/tabs'

const tabs = [
  ['properties', SlidersHorizontal, 'properties.title'],
  ['agent', Bot, 'agent.title'],
] as const satisfies ReadonlyArray<readonly [Panel, typeof Bot, string]>

/** The right pane, as Koharu's earlier releases had it: Properties, the selected texts' type
 * settings over the page's layers, and the Agent, as tabs. The agent's tab stays mounted, so a
 * switch leaves its transcript where it was. */
export function RightSidebar() {
  const { t } = useTranslation()
  const stored = useKoharuStore((state) => state.panel)
  const showPanel = useKoharuStore((state) => state.showPanel)
  // The Layers and Story panels are no longer in the pane, so what asks for one shows Properties.
  const panel = stored === 'agent' ? 'agent' : 'properties'
  // The shown tab in the accent colour, hovered or not, its underline too.
  const tab =
    'h-7 flex-1 gap-1 px-1.5 text-[10px] font-semibold after:bg-primary data-active:text-primary data-active:hover:text-primary [&_svg]:size-3'
  return (
    <aside className='flex h-full min-h-0 flex-col bg-[var(--surface-panel)]'>
      <Tabs
        value={panel}
        onValueChange={(next) => showPanel(next as Panel)}
        className='min-h-0 flex-1 gap-0'
      >
        <TabsList
          variant='line'
          className='h-10 w-full shrink-0 justify-start rounded-none border-b border-border/80 px-1'
        >
          {tabs.map(([value, Icon, title]) => (
            <TabsTrigger key={value} value={value} className={tab}>
              <Icon /> {t(title)}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value='properties' className='flex min-h-0 flex-col'>
          <Inspector />
        </TabsContent>
        <TabsContent value='agent' keepMounted className='flex min-h-0 flex-col'>
          <AgentPanel />
        </TabsContent>
      </Tabs>
    </aside>
  )
}
