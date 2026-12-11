/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  AlarmClock as LucideAlarmClock,
  AppWindow as LucideAppWindow,
  Archive as LucideArchive,
  ArrowDown as LucideArrowDown,
  ArrowLeft as LucideArrowLeft,
  ArrowLeftRight as LucideArrowLeftRight,
  ArrowRight as LucideArrowRight,
  ArrowUp as LucideArrowUp,
  ArrowUpDown as LucideArrowUpDown,
  ArrowUpRight as LucideArrowUpRight,
  BookOpen as LucideBookOpen,
  Bot as LucideBot,
  Brain as LucideBrain,
  BrushCleaning as LucideBrushCleaning,
  Bug as LucideBug,
  Cable as LucideCable,
  Calendar as LucideCalendar,
  CalendarDays as LucideCalendarDays,
  Cat as LucideCat,
  ChartSpline as LucideChartSpline,
  Check as LucideCheck,
  ChevronDown as LucideChevronDown,
  ChevronLeft as LucideChevronLeft,
  ChevronRight as LucideChevronRight,
  ChevronUp as LucideChevronUp,
  CircleAlert as LucideCircleAlert,
  CircleArrowLeft as LucideCircleArrowLeft,
  CircleCheck as LucideCircleCheck,
  CircleHelp as LucideCircleHelp,
  CirclePause as LucideCirclePause,
  CirclePlay as LucideCirclePlay,
  CirclePlus as LucideCirclePlus,
  CircleX as LucideCircleX,
  Clock as LucideClock,
  Cloud as LucideCloud,
  CloudUpload as LucideCloudUpload,
  Command as LucideCommand,
  Copy as LucideCopy,
  CornerDownRight as LucideCornerDownRight,
  Crown as LucideCrown,
  Download as LucideDownload,
  Ellipsis as LucideEllipsis,
  ExternalLink as LucideExternalLink,
  Eye as LucideEye,
  EyeOff as LucideEyeOff,
  FileCode as LucideFileCode,
  FileDiff as LucideFileDiff,
  FilePenLine as LucideFilePenLine,
  FileSearch as LucideFileSearch,
  FileText as LucideFileText,
  Flame as LucideFlame,
  FolderClosed as LucideFolderClosed,
  FolderCode as LucideFolderCode,
  FolderOpen as LucideFolderOpen,
  FolderPlus as LucideFolderPlus,
  FolderUp as LucideFolderUp,
  Funnel as LucideFunnel,
  Gauge as LucideGauge,
  Ghost as LucideGhost,
  GitBranch as LucideGitBranch,
  GitCommitHorizontal as LucideGitCommitHorizontal,
  GitFork as LucideGitFork,
  GitMerge as LucideGitMerge,
  Globe as LucideGlobe,
  GripVertical as LucideGripVertical,
  HeartPulse as LucideHeartPulse,
  History as LucideHistory,
  Hourglass as LucideHourglass,
  Inbox as LucideInbox,
  Info as LucideInfo,
  Key as LucideKey,
  Keyboard as LucideKeyboard,
  LayoutDashboard as LucideLayoutDashboard,
  LayoutGrid as LucideLayoutGrid,
  LayoutList as LucideLayoutList,
  Link as LucideLink,
  List as LucideList,
  ListChecks as LucideListChecks,
  ListChevronsDownUp as LucideListChevronsDownUp,
  ListChevronsUpDown as LucideListChevronsUpDown,
  ListTodo as LucideListTodo,
  ListTree as LucideListTree,
  LoaderCircle as LucideLoaderCircle,
  Lock as LucideLock,
  LogIn as LucideLogIn,
  Mail as LucideMail,
  Maximize as LucideMaximize,
  Megaphone as LucideMegaphone,
  MessageSquare as LucideMessageSquare,
  MessageSquareMore as LucideMessageSquareMore,
  MessagesSquare as LucideMessagesSquare,
  Minimize as LucideMinimize,
  Minus as LucideMinus,
  Monitor as LucideMonitor,
  Moon as LucideMoon,
  NotebookText as LucideNotebookText,
  PanelRight as LucidePanelRight,
  PanelRightClose as LucidePanelRightClose,
  PanelRightOpen as LucidePanelRightOpen,
  Paperclip as LucidePaperclip,
  Pause as LucidePause,
  PenLine as LucidePenLine,
  Pencil as LucidePencil,
  Pin as LucidePin,
  Play as LucidePlay,
  Plug as LucidePlug,
  Plus as LucidePlus,
  Power as LucidePower,
  Presentation as LucidePresentation,
  Puzzle as LucidePuzzle,
  Quote as LucideQuote,
  Redo2 as LucideRedo2,
  RefreshCw as LucideRefreshCw,
  Save as LucideSave,
  Search as LucideSearch,
  Send as LucideSend,
  Settings as LucideSettings,
  Settings2 as LucideSettings2,
  Share as LucideShare,
  Shield as LucideShield,
  ShieldCheck as LucideShieldCheck,
  SlidersHorizontal as LucideSlidersHorizontal,
  SlidersVertical as LucideSlidersVertical,
  Square as LucideSquare,
  SquareCheckBig as LucideSquareCheckBig,
  SquarePen as LucideSquarePen,
  Star as LucideStar,
  Sun as LucideSun,
  Tag as LucideTag,
  Terminal as LucideTerminal,
  TestTubeDiagonal as LucideTestTubeDiagonal,
  Timer as LucideTimer,
  Toolbox as LucideToolbox,
  Trash as LucideTrash,
  TriangleAlert as LucideTriangleAlert,
  Undo2 as LucideUndo2,
  Upload as LucideUpload,
  Usb as LucideUsb,
  User as LucideUser,
  UserMinus as LucideUserMinus,
  UserPlus as LucideUserPlus,
  Users as LucideUsers,
  WandSparkles as LucideWandSparkles,
  Wrench as LucideWrench,
  X as LucideX,
  Zap as LucideZap,
  ZoomIn as LucideZoomIn,
  ZoomOut as LucideZoomOut,
} from 'lucide-react';
import { createIcon } from './createIcon';
import { GithubSvg, HammerAndAnvilSvg, MagicHatSvg, MosaicSvg } from './customIcons';

export type { IconProps } from './createIcon';

export const Add = createIcon('Add', LucideCirclePlus);
export const AddUser = createIcon('AddUser', LucideUserPlus);
export const AlarmClock = createIcon('AlarmClock', LucideAlarmClock);
export const Archive = createIcon('Archive', LucideArchive);
export const AllApplication = createIcon('AllApplication', LucideLayoutGrid);
export const Announcement = createIcon('Announcement', LucideMegaphone);
export const ArrowCircleLeft = createIcon('ArrowCircleLeft', LucideCircleArrowLeft);
export const ArrowDown = createIcon('ArrowDown', LucideArrowDown);
export const ArrowLeft = createIcon('ArrowLeft', LucideArrowLeft);
export const ArrowRight = createIcon('ArrowRight', LucideArrowRight);
export const ArrowRightUp = createIcon('ArrowRightUp', LucideArrowUpRight);
export const ArrowUp = createIcon('ArrowUp', LucideArrowUp);
export const Attention = createIcon('Attention', LucideCircleAlert);
export const BookOpen = createIcon('BookOpen', LucideBookOpen);
export const Brain = createIcon('Brain', LucideBrain);
export const BranchTwo = createIcon('BranchTwo', LucideGitBranch);
export const Browser = createIcon('Browser', LucideAppWindow);
export const Bug = createIcon('Bug', LucideBug);
export const Calendar = createIcon('Calendar', LucideCalendar);
export const CalendarThirty = createIcon('CalendarThirty', LucideCalendarDays);
export const Cat = createIcon('Cat', LucideCat);
export const Caution = createIcon('Caution', LucideTriangleAlert);
export const ChartSpline = createIcon('ChartSpline', LucideChartSpline);
export const Check = createIcon('Check', LucideCheck);
export const CheckCorrect = createIcon('CheckCorrect', LucideSquareCheckBig);
export const CheckOne = createIcon('CheckOne', LucideCircleCheck);
export const Checklist = createIcon('Checklist', LucideListChecks);
export const Clear = createIcon('Clear', LucideBrushCleaning);
export const Close = createIcon('Close', LucideX);
export const CloseOne = createIcon('CloseOne', LucideCircleX);
export const CloseSmall = createIcon('CloseSmall', LucideX);
export const Command = createIcon('Command', LucideCommand);
export const Comment = createIcon('Comment', LucideMessageSquareMore);
export const Communication = createIcon('Communication', LucideMessagesSquare);
export const Computer = createIcon('Computer', LucideMonitor);
export const Config = createIcon('Config', LucideSettings2);
export const Connection = createIcon('Connection', LucideCable);
export const Copy = createIcon('Copy', LucideCopy);
export const CornerDownRight = createIcon('CornerDownRight', LucideCornerDownRight);
export const Crown = createIcon('Crown', LucideCrown, { fillable: true });
export const Dashboard = createIcon('Dashboard', LucideLayoutDashboard);
export const Delete = createIcon('Delete', LucideTrash);
export const DeleteFour = createIcon('DeleteFour', LucideTrash);
export const DeleteOne = createIcon('DeleteOne', LucideTrash);
export const DocDetail = createIcon('DocDetail', LucideFileText);
export const DocSearch = createIcon('DocSearch', LucideFileSearch);
export const Down = createIcon('Down', LucideChevronDown);
export const Download = createIcon('Download', LucideDownload);
export const Drag = createIcon('Drag', LucideGripVertical);
export const Earth = createIcon('Earth', LucideGlobe);
export const Edit = createIcon('Edit', LucidePenLine);
export const EditOne = createIcon('EditOne', LucideFilePenLine);
export const EditTwo = createIcon('EditTwo', LucideSquarePen);
export const ExpandDownOne = createIcon('ExpandDownOne', LucideListChevronsUpDown);
export const ExpandLeft = createIcon('ExpandLeft', LucidePanelRightClose);
export const ExpandRight = createIcon('ExpandRight', LucidePanelRightOpen);
export const Export = createIcon('Export', LucideShare);
export const FileCode = createIcon('FileCode', LucideFileCode);
export const FileDiff = createIcon('FileDiff', LucideFileDiff);
export const FileText = createIcon('FileText', LucideFileText);
export const Filter = createIcon('Filter', LucideFunnel);
export const Fire = createIcon('Fire', LucideFlame, { fillable: true });
export const FoldUpOne = createIcon('FoldUpOne', LucideListChevronsDownUp);
export const FolderClose = createIcon('FolderClose', LucideFolderClosed);
export const FolderCode = createIcon('FolderCode', LucideFolderCode);
export const FolderCodeOne = createIcon('FolderCodeOne', LucideFolderOpen);
export const FolderOpen = createIcon('FolderOpen', LucideFolderOpen);
export const FolderPlus = createIcon('FolderPlus', LucideFolderPlus);
export const FolderUpload = createIcon('FolderUpload', LucideFolderUp);
export const FullScreen = createIcon('FullScreen', LucideMaximize);
export const Ghost = createIcon('Ghost', LucideGhost);
export const GitCommit = createIcon('GitCommit', LucideGitCommitHorizontal);
export const GitMerge = createIcon('GitMerge', LucideGitMerge);
export const Github = createIcon('Github', GithubSvg);
export const HammerAndAnvil = createIcon('HammerAndAnvil', HammerAndAnvilSvg);
export const Heartbeat = createIcon('Heartbeat', LucideHeartPulse);
export const Help = createIcon('Help', LucideCircleHelp);
export const History = createIcon('History', LucideHistory);
export const Hourglass = createIcon('Hourglass', LucideHourglass);
export const Inbox = createIcon('Inbox', LucideInbox);
export const Info = createIcon('Info', LucideInfo);
export const Key = createIcon('Key', LucideKey);
export const Keyboard = createIcon('Keyboard', LucideKeyboard);
export const Left = createIcon('Left', LucideChevronLeft);
export const Lightning = createIcon('Lightning', LucideZap, { fillable: true });
export const Link = createIcon('Link', LucideLink);
export const LinkCloud = createIcon('LinkCloud', LucideCloud);
export const LinkOut = createIcon('LinkOut', LucideExternalLink);
export const ListCheckbox = createIcon('ListCheckbox', LucideListTodo);
export const ListView = createIcon('ListView', LucideList);
export const Loading = createIcon('Loading', LucideLoaderCircle);
export const LoadingOne = createIcon('LoadingOne', LucideLoaderCircle);
export const LoadingTwo = createIcon('LoadingTwo', LucideLoaderCircle);
export const Lock = createIcon('Lock', LucideLock);
export const Login = createIcon('Login', LucideLogIn);
export const Magic = createIcon('Magic', LucideWandSparkles);
export const MagicHat = createIcon('MagicHat', MagicHatSvg);
export const Mail = createIcon('Mail', LucideMail);
export const MessageOne = createIcon('MessageOne', LucideMessageSquare);
export const Minus = createIcon('Minus', LucideMinus);
export const Moon = createIcon('Moon', LucideMoon, { fillable: true });
export const MoreOne = createIcon('MoreOne', LucideEllipsis);
export const Mosaic = createIcon('Mosaic', MosaicSvg);
export const Notes = createIcon('Notes', LucideNotebookText);
export const OffScreen = createIcon('OffScreen', LucideMinimize);
export const Paperclip = createIcon('Paperclip', LucidePaperclip);
export const Pause = createIcon('Pause', LucidePause, { fillable: true });
export const PauseOne = createIcon('PauseOne', LucideCirclePause);
export const PeopleMinus = createIcon('PeopleMinus', LucideUserMinus);
export const Peoples = createIcon('Peoples', LucideUsers);
export const Play = createIcon('Play', LucideCirclePlay);
export const PlayOne = createIcon('PlayOne', LucidePlay, { fillable: true });
export const Plug = createIcon('Plug', LucidePlug);
export const Plus = createIcon('Plus', LucidePlus);
export const Power = createIcon('Power', LucidePower);
export const PreviewClose = createIcon('PreviewClose', LucideEyeOff);
export const PreviewOpen = createIcon('PreviewOpen', LucideEye);
export const Pushpin = createIcon('Pushpin', LucidePin, { fillable: true });
export const Puzzle = createIcon('Puzzle', LucidePuzzle, { fillable: true });
export const Quote = createIcon('Quote', LucideQuote, { fillable: true });
export const Redo = createIcon('Redo', LucideRedo2);
export const Refresh = createIcon('Refresh', LucideRefreshCw);
export const Right = createIcon('Right', LucideChevronRight);
export const RightBar = createIcon('RightBar', LucidePanelRight);
export const RightBranchOne = createIcon('RightBranchOne', LucideGitFork);
export const Robot = createIcon('Robot', LucideBot);
export const Save = createIcon('Save', LucideSave);
export const Search = createIcon('Search', LucideSearch);
export const Send = createIcon('Send', LucideSend);
export const SendOne = createIcon('SendOne', LucideSend);
export const SettingOne = createIcon('SettingOne', LucideSettings);
export const SettingTwo = createIcon('SettingTwo', LucideSettings);
export const Shield = createIcon('Shield', LucideShield, { fillable: true });
export const ShieldCheck = createIcon('ShieldCheck', LucideShieldCheck);
export const SlidersVertical = createIcon('SlidersVertical', LucideSlidersVertical);
export const SortTwo = createIcon('SortTwo', LucideArrowUpDown);
export const Speed = createIcon('Speed', LucideGauge);
export const Square = createIcon('Square', LucideSquare, { fillable: true });
export const Star = createIcon('Star', LucideStar, { fillable: true });
export const SunOne = createIcon('SunOne', LucideSun);
export const Switch = createIcon('Switch', LucideArrowLeftRight);
export const System = createIcon('System', LucideSlidersHorizontal);
export const TagIcon = createIcon('TagIcon', LucideTag);
export const Terminal = createIcon('Terminal', LucideTerminal);
export const TestTube = createIcon('TestTube', LucideTestTubeDiagonal);
export const Time = createIcon('Time', LucideClock);
export const Timer = createIcon('Timer', LucideTimer);
export const Tool = createIcon('Tool', LucideWrench);
export const Toolkit = createIcon('Toolkit', LucideToolbox);
export const TreeList = createIcon('TreeList', LucideListTree);
export const Undo = createIcon('Undo', LucideUndo2);
export const Up = createIcon('Up', LucideChevronUp);
export const Upload = createIcon('Upload', LucideUpload);
export const UploadOne = createIcon('UploadOne', LucideCloudUpload);
export const Usb = createIcon('Usb', LucideUsb);
export const User = createIcon('User', LucideUser);
export const ViewGridList = createIcon('ViewGridList', LucideLayoutList);
export const ViewList = createIcon('ViewList', LucideList);
export const Workbench = createIcon('Workbench', LucidePresentation);
export const Write = createIcon('Write', LucidePencil);
export const ZoomIn = createIcon('ZoomIn', LucideZoomIn);
export const ZoomOut = createIcon('ZoomOut', LucideZoomOut);
