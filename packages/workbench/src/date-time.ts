import {parseAbsolute,type ZonedDateTime} from '@internationalized/date';

/** The API stores instants; the picker displays the viewer's local clock. */
export function pickerDateTime(iso:string,timeZone:string):ZonedDateTime|null{
 return iso?parseAbsolute(iso,timeZone):null;
}
export function filterInstant(value:ZonedDateTime|null):string{
 return value?new Date(value.toAbsoluteString()).toISOString():'';
}
