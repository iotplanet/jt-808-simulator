import {Table} from '@heroui/react/table';
import type {ComponentProps} from 'react';

/** Use action-only tables (selectionMode="none") so every row press toggles once.
 * HeroUI handles Enter, pointer input, and interactive children independently. */
export function ExpandableTableRow({expanded,onToggle,className='',...props}:Omit<ComponentProps<typeof Table.Row>,'onAction'|'className'>&{
 expanded:boolean;onToggle:()=>void;className?:string;
}){
 // data-expanded is owned by React Aria's tree rows; keep inline details separate.
 return <Table.Row {...props} className={`expandable-table-row ${className}`} data-detail-expanded={expanded} onAction={onToggle}/>;
}
