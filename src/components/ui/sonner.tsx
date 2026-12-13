import { Check, CircleAlert } from 'lucide-react'
import { Toaster as Sonner } from 'sonner'

export function Toaster() {
  return <Sonner position="bottom-center" theme="dark"
    icons={{ success: <Check size={17}/>, error: <CircleAlert size={17}/> }}
    toastOptions={{ unstyled: true, classNames: { toast: 'studio-toast float' } }}/>
}

export { toast } from 'sonner'
