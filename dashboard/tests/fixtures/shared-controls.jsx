import React from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import '@/index.css'
import '@/glass-sidebar.css'
import '@pr-federation/react/styles.css'
import { initTheme } from '@/lib/theme'
import { setLocale, useLocale } from '@/lib/locale'
import { Toaster } from '@/components/ui/toaster'
import { toast } from '@/components/ui/use-toast'
import { Carousel, CarouselContent, CarouselItem, CarouselPrevious, CarouselNext } from '@/components/ui/carousel'
document.documentElement.dataset.repo = 'ovnis-pr'
initTheme()
setLocale(new URLSearchParams(location.search).get('locale') || 'en')
function Fixture() {
  const { locale } = useLocale()
  const [api, setApi] = React.useState()
  const [selected, setSelected] = React.useState(0)
  React.useEffect(() => {
    if (!api) return
    const update = () => setSelected(api.selectedScrollSnap())
    api.on('select', update)
    return () => { api.off('select', update) }
  }, [api])
  return <main style={{padding: '20px'}}><h1>OVNIS synthetic control fixture</h1>
    <button style={{padding:'12px',border:'1px solid'}} onClick={() => toast({title: locale === 'es' ? 'Aviso de prueba' : 'Synthetic notification', description:'No case or source data'})}>Show notification</button>
    <Carousel setApi={setApi} opts={{watchDrag:false}} className="mx-auto my-16 w-[calc(100%-96px)] max-w-[500px]">
      <CarouselContent>{[0,1,2].map(i=><CarouselItem key={i}><div className="border p-12 text-center">Fixture slide {i+1}</div></CarouselItem>)}</CarouselContent>
      <CarouselPrevious/><CarouselNext/>
    </Carousel>
    <output data-testid="selected-slide">{selected}</output>
    <Toaster/>
  </main>
}
createRoot(document.getElementById('root')).render(<Fixture/>)
