import type {ComponentProps,ReactNode} from 'react';
import {Alert} from '@heroui/react/alert';
import './inline-alert.css';

/** Keep the official Alert skin; only adapt the content and action layout. */
export function InlineAlert({title,children,actions,indicator,className='',...props}:Omit<ComponentProps<typeof Alert>,'title'|'children'>&{title:ReactNode;children?:ReactNode;actions?:ReactNode;indicator?:ReactNode}){
 return <Alert {...props} className={`wb-inline-alert ${className}`}><Alert.Indicator>{indicator}</Alert.Indicator><Alert.Content><Alert.Title>{title}</Alert.Title>{children&&<Alert.Description>{children}</Alert.Description>}</Alert.Content>{actions&&<div className="wb-inline-alert-actions">{actions}</div>}</Alert>;
}
