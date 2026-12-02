using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;
using System.Windows.Controls.Primitives;
using System.Windows.Threading;

namespace DeepslateWorks
{
    /// <summary>
    /// 3.2.0 (planner 2026-10-02): the app as the front door, and votes before play. The Play tab shows the server in the
    /// site's words (refreshed every 10 s while the window is open), who's online, the pinned news item and "Open the
    /// site"; an admin gets Start for a server that is switched off or crashed. A sleeping server is woken when the app
    /// opens and when Play is pressed. A must-vote poll not answered yet opens the Vote tab, oldest first, and keeps Play
    /// shut ("Vote first, it takes ten seconds") until it is answered; the install steps themselves are never held.
    /// </summary>
    sealed partial class AppUi
    {
        public TabItem VoteTab;
        TextBlock VoteStep, VoteTitle, VoteNote, VoteError, VoteTabText;
        Button VoteButton;
        StackPanel VoteBody;
        // the card of the pane (3.6.1): the live server's on the Play tab, the test server's on the Test tab
        Border ServerBox => P.ServerBox;
        Border NewsBox => P.NewsBox;
        Ellipse ServerDot => P.ServerDot;
        TextBlock ServerLineText => P.ServerLine;
        TextBlock ServerHint => P.ServerHint;
        TextBlock ServerOnline => P.ServerOnline;
        TextBlock NewsText => P.NewsText;
        TextBlock NewsMeta => P.NewsMeta;
        TextBlock NewsOpen => P.NewsOpen;
        Hyperlink SiteLink => P.SiteLink;
        Button StartButton => P.StartButton;

        public HomeInfo SiteNow;
        DispatcherTimer HomeTimer, VoteNextTimer;
        volatile bool homeBusy;
        bool homeSim;                                    // screenshots: what the site would say, no calls
        bool wokeAtOpen;
        readonly HashSet<string> answered = new HashSet<string>();
        int answeredThisRound;
        VoteItem VoteShown;
        List<string> VotePicked = new List<string>();
        bool voteResults, voteBusy, ballotOpened;
        bool extrasAfter;                                // the Extras tab's download, once the waiting run has ended
        bool playAfterVotes;                             // 3.5.4: Play was asked for while a vote waited: it starts once all are answered

        void WantPlayAfterVotes(string why)
        {
            if (!playAfterVotes) Log.Line("window: Play asked for (" + why + ") with a vote to answer: the Vote tab, then the game");
            playAfterVotes = true;
        }

        public const int HomeEverySec = 10;

        /// <summary>Votes still to answer: the site lists them until they are answered (a ballot on the site, a poll here).</summary>
        List<VoteItem> PendingVotes => SiteNow != null && SiteNow.SignedIn ? SiteNow.Votes.Where(v => !answered.Contains(v.Id)).ToList() : new List<VoteItem>();
        /// <summary>3.6.1: the live server's votes hold the Play tab only; the test server's door has its own rules. 3.6.6: so
        /// does the first-time guide while it is open.</summary>
        public bool VotesBlock => P.IsLive && (PendingVotes.Count > 0 || TourOpen);

        void WireHome()
        {
            var w = Window;
            T F<T>(string n) where T : class => w.FindName(n) as T ?? throw new InvalidOperationException("the window has no " + n);
            VoteTab = F<TabItem>("VoteTab"); VoteButton = F<Button>("VoteButton"); VoteBody = F<StackPanel>("VoteBody");
            VoteTabText = w.FindName("VoteTabText") as TextBlock;
            VoteStep = F<TextBlock>("VoteStep"); VoteTitle = F<TextBlock>("VoteTitle"); VoteNote = F<TextBlock>("VoteNote"); VoteError = F<TextBlock>("VoteError");
            SiteLink.Click += (s, e) => OpenSite(SiteNow?.Site ?? Env.PortalUrl);
            // 3.5.3: the whole news card opens it on the site (the Votes page for news about a vote)
            // 3.5.5 (Alex, 2026-10-06): nothing on the Play tab scrolls; the window grows to show it all
            P.NewsScroll.ScrollChanged += (s, e) => FitPlayTab();
            P.PlayScroll.ScrollChanged += (s, e) => FitPlayTab();
            StartButton.Content = UiText.StartLiveButton;   // 3.6.1 (item 10): it names the server it starts
            NewsBox.MouseLeftButtonUp += (s, e) =>
            {
                if (OnScrollBar(e.OriginalSource as DependencyObject)) return;   // scrolling a long news item is not a click on it
                var u = SiteHome.NewsUrl(SiteNow); Log.Line("window: news opened on the site"); OpenSite(u);
            };
            StartButton.Click += (s, e) => OnStartServer();
            VoteButton.Click += (s, e) => OnVoteButton();
            HomeTimer = new DispatcherTimer(DispatcherPriority.Normal, w.Dispatcher) { Interval = TimeSpan.FromSeconds(HomeEverySec) };
            HomeTimer.Tick += (s, e) => RefreshHome();
            VoteNextTimer = new DispatcherTimer(DispatcherPriority.Normal, w.Dispatcher) { Interval = TimeSpan.FromSeconds(4) };
            VoteNextTimer.Tick += (s, e) => NextVote();
        }

        public const double BaseMinHeight = 560;

        /// <summary>3.5.5 (Alex, 2026-10-06: "all text should be visible at all times"): when the news or the steps are taller
        /// than their box, the window grows by what is missing, up to the screen's work area, and that height becomes its
        /// smallest, so dragging it smaller cannot hide text either. Only on a screen too small for it all does the news scroll.</summary>
        void FitPlayTab()
        {
            var pane = ShownPane;
            if (fitting || Window.WindowState != WindowState.Normal || (Tabs.SelectedItem != PlayTab && pane.IsLive)) return;
            fitting = true;
            try
            {
                double Over(ScrollViewer sv) => sv == null || !sv.IsVisible ? 0 : sv.ExtentHeight - sv.ViewportHeight;
                var missing = Math.Max(Over(pane.NewsScroll), Over(pane.PlayScroll));
                if (missing <= 0.5) return;
                var wa = SystemParameters.WorkArea;
                var want = Math.Min(Math.Ceiling(Window.ActualHeight + missing), wa.Height);
                if (want <= Window.ActualHeight + 0.5) return;   // the screen has no more room
                Window.MinHeight = Math.Max(BaseMinHeight, want);
                Window.Height = want;
                if (Window.Top + want > wa.Bottom) Window.Top = Math.Max(wa.Top, wa.Bottom - want);
                Log.Line(string.Format("window: taller so the Play tab shows everything: {0:0} px", want));
            }
            catch { }
            finally { fitting = false; }
        }
        bool fitting;

        static bool OnScrollBar(DependencyObject d)
        {
            for (; d != null; d = d is Visual || d is System.Windows.Media.Media3D.Visual3D ? VisualTreeHelper.GetParent(d) : LogicalTreeHelper.GetParent(d))
                if (d is ScrollBar) return true;
            return false;
        }

        void StartHome() { RefreshHome(); HomeTimer.Start(); }
        void StopHome() { try { HomeTimer.Stop(); VoteNextTimer.Stop(); } catch { } }

        static void OpenSite(string url)
        {
            try { Engine.OpenUrl(url); } catch (Exception e) { Log.Line("window: could not open the site: " + e.Message); }
        }

        /// <summary>Asks the site (on a thread of its own; the window never waits for it) and shows the answer.</summary>
        public void RefreshHome()
        {
            if (homeSim || homeBusy) return;
            homeBusy = true;
            var d = Window.Dispatcher;
            new Thread(() =>
            {
                HomeInfo h = null; Exception err = null;
                try { h = SiteHome.Fetch(); } catch (Exception e) { err = e; }
                finally { homeBusy = false; }
                try
                {
                    d.BeginInvoke(new Action(() =>
                    {
                        if (h != null) ApplyHome(h);
                        else if (SiteNow == null) { ServerLineText.Text = "Can't reach " + Env.SiteHost + " right now."; SetHero(null); Log.Line("window: the site's home could not be read: " + err?.Message); }
                    }));
                }
                catch { }
            }) { IsBackground = true, Name = "site home" }.Start();
        }

        void ApplyHome(HomeInfo h)
        {
            var first = SiteNow == null;
            SiteNow = h;
            ShowServer(h);
            if (!homeSim) SyncTestTab(h.SignedIn && h.Test);   // 3.6.3 (docs/57): the Test tab is made for an admin or a tester only, and asked about only then
            // Wake on open: a sleeping server starts booting the moment the app opens (the site decides: Asleep only, for
            // members the door would let in, one start however often). The run's own wake is the same call.
            if (!homeSim && !wokeAtOpen && h.SignedIn && h.Server.Asleep) { wokeAtOpen = true; WakeNow("opened"); }
            if (first) Log.Line(string.Format("window: the server is {0}{1}", h.Server.State, h.SignedIn ? string.Format(", {0} vote(s) to answer", h.Votes.Count) : ", not signed in yet"));
            if (Guided > 0) return;   // the guided setup first; the votes come after it
            MaybeStartTour();   // 3.6.6: the first-time guide, before the votes
            if (TourOpen) { GatePlay(); UpdateVoteBadge(); return; }
            var pending = PendingVotes;
            if (pending.Count > 0)
            {
                if (VoteShown == null || (!voteResults && !pending.Any(v => v.Id == VoteShown.Id))) ShowVote(pending[0], VoteTab.Visibility != Visibility.Visible);
            }
            else if (VoteTab.Visibility == Visibility.Visible && !voteResults) FinishVotes();
            GatePlay();
            UpdateVoteBadge();
        }

        void ShowServer(HomeInfo h)
        {
            var s = h.Server;
            ServerDot.Fill = NewBrush(Theme.ToneKey(s.Tone));
            if (ShownPane.IsLive) SetHero(h);   // 3.4.0: the pill on the banner says the same, shortened (3.6.1: while its tab is shown)
            ServerLineText.Text = SiteHome.ServerLine(s);
            var hint = s.State == "online" || s.Waking ? "" : s.Hint;
            ServerHint.Text = hint; ServerHint.Visibility = string.IsNullOrEmpty(hint) ? Visibility.Collapsed : Visibility.Visible;
            var online = SiteHome.OnlineLine(h);
            ServerOnline.Text = online; ServerOnline.Visibility = string.IsNullOrEmpty(online) ? Visibility.Collapsed : Visibility.Visible;
            ShowHeads(h);   // 3.4.0 (docs/21 §7): their heads before the names
            StartButton.Visibility = h.Admin && s.CanStart ? Visibility.Visible : Visibility.Collapsed;
            if (h.News != null)
            {
                NewsText.Text = SiteHome.NewsShort(h.News.Body);
                NewsMeta.Text = string.Join(" · ", new[] { h.News.Author, h.News.At }.Where(x => !string.IsNullOrEmpty(x)));
                NewsMeta.Visibility = NewsMeta.Text.Length > 0 ? Visibility.Visible : Visibility.Collapsed;
                NewsOpen.Text = SiteHome.NewsAction(SiteHome.NewsUrl(h));
                NewsBox.Visibility = Visibility.Visible;
            }
            else NewsBox.Visibility = Visibility.Collapsed;
            VerServer = s.Line; UpdateAppFooter();
            ShowWakeHint();
        }

        /// <summary>Under the Play button while a wake runs: the game loads anyway, the server boots meanwhile.</summary>
        void ShowWakeHint()
        {
            if (Mode == "asking" || reviewing) return;   // 3.3.1: no Play hint on the question cards
            if (Count != null && Count.Running) return;   // "Click anywhere to stop" has the line
            if (VotesBlock && Guided == 0 && (Mode == "idle" || Mode == "ready")) return;   // GatePlay has it
            if (P.HeldByOther) return;   // 3.6.1: the line says why Play is shut
            var server = PaneServer;
            var waking = server != null && server.Waking && (Mode == "ready" || Mode == "running" || Mode == "idle");
            if (waking) { PlayHint.Text = SiteHome.ServerLine(server); PlayHint.Visibility = Visibility.Visible; }
            else if (PlayHint.Text != null && PlayHint.Text.StartsWith("Waking the server")) PlayHint.Visibility = Visibility.Collapsed;
        }

        /// <summary>3.6.1: the pane's server as the site last said: the home's for live, the Test section's for test.</summary>
        ServerInfo PaneServer => P.IsLive ? (SiteNow != null && SiteNow.SignedIn ? SiteNow.Server : null) : P.Server;

        /// <summary>The site's wake, from the app: when it opens on a sleeping server, and when Play is pressed. 3.6.1: the
        /// pane's server, by name.</summary>
        void WakeNow(string why)
        {
            if (homeSim) return;
            var d = Window.Dispatcher;
            var target = P.Target;
            new Thread(() =>
            {
                try { SiteHome.Wake(target); Log.Line("wake (" + why + ", " + target + "): asked the site to wake the server"); }
                catch (Exception e) { Log.Line("wake (" + why + ", " + target + "): not started (" + SiteHome.Why(e) + ")"); }
                try { d.BeginInvoke(new Action(() => { if (target == PlayPane.Live) RefreshHome(); else RefreshTestSection(); })); } catch { }
            }) { IsBackground = true, Name = "wake" }.Start();
        }

        void WakeIfAsleep(string why) { var s = PaneServer; if (s != null && s.Asleep) WakeNow(why); }

        // Admins: Start, for a server that is switched off or crashed (a wake never starts those). The site's audited start.
        void OnStartServer()
        {
            if (SiteNow == null || !SiteNow.Admin) return;
            var r = MessageBox.Show(Window, UiText.StartServerQuestion, Env.PackName, MessageBoxButton.YesNo, MessageBoxImage.Question);
            if (r != MessageBoxResult.Yes) return;
            StartButton.IsEnabled = false;
            var d = Window.Dispatcher;
            new Thread(() =>
            {
                string err = null;
                try { SiteHome.Start(); Log.Line("window: Start sent to the server (admin)"); }
                catch (Exception e) { err = SiteHome.Why(e); Log.Line("window: Start refused: " + err); }
                try
                {
                    d.BeginInvoke(new Action(() =>
                    {
                        StartButton.IsEnabled = true;
                        if (err != null) { MessageBox.Show(Window, err, Env.PackName, MessageBoxButton.OK, MessageBoxImage.Warning); return; }
                        StartButton.Visibility = Visibility.Collapsed;
                        ServerLineText.Text = UiText.StartSent;
                        RefreshHome();
                    }));
                }
                catch { }
            }) { IsBackground = true, Name = "start" }.Start();
        }

        // ---- votes before play --------------------------------------------------------------------------------------

        /// <summary>Play stays shut while a vote waits (every tick: whatever else turned it on). The countdown stops.</summary>
        void GatePlay()
        {
            if (Guided > 0 || !(Mode == "idle" || Mode == "ready")) return;
            if (!VotesBlock) return;
            if (Count != null && Count.Running) { CancelCountdown("a vote to answer"); HideCountdown(); }
            var news = SiteHome.OnlyNews(PendingVotes);   // 3.6.6: only news to confirm: the button and hint say so
            var tour = TourOpen;                          // 3.6.6: the first-time guide first
            var label = tour ? UiText.TourFirstButton : news ? UiText.ReadFirstButton : SiteNow?.VoteFirstButton ?? SiteHome.VoteFirstButton;
            var hint = tour ? UiText.TourFirstHint : news ? UiText.ReadFirstHint : UiText.VoteFirstHint;
            // 3.5.4 (Alex, 2026-10-06): the button stays pressable: it takes them to the vote, and the game starts after it
            if (!PlayButton.IsEnabled || !Equals(PlayButton.Content, label)) { PlayButton.Content = label; PlayButton.IsEnabled = true; }
            if (PlayHint.Text != hint) PlayHint.Text = hint;
            PlayHint.Visibility = Visibility.Visible;
        }

        /// <summary>Back to the Vote tab (Play pressed, the website's Play, a relaunch asked for while a vote waits).</summary>
        void ShowVoteTab()
        {
            if (TourOpen) return;   // 3.6.6: the guide has the window; the votes come after it
            var p = PendingVotes;
            if (p.Count == 0) return;
            if (VoteShown == null || !p.Any(v => v.Id == VoteShown.Id)) ShowVote(p[0], true);
            VoteTab.Visibility = Visibility.Visible;
            Tabs.SelectedItem = VoteTab;
        }

        void ShowVote(VoteItem item, bool select)
        {
            VoteNextTimer.Stop();
            VoteShown = item; voteResults = false; voteBusy = false; ballotOpened = false;
            VotePicked = new List<string>(item.Poll?.Mine ?? new List<string>());
            VoteError.Text = "";
            VoteBody.Children.Clear();
            optionCards.Clear();
            var left = PendingVotes.Count;
            VoteStep.Text = SiteHome.StepLine(answeredThisRound, answeredThisRound + Math.Max(1, left)).ToUpperInvariant();   // 3.4.0: a small upper-case label (docs/21 §4)
            VoteTab.Visibility = Visibility.Visible;
            if (item.Poll != null)
            {
                var p = item.Poll;
                VoteTitle.Text = p.Question;
                VoteNote.Text = SiteHome.PickNote(p);
                var group = "poll-" + p.Id;
                var grid = AppWindow.CardGrid();
                foreach (var o in p.Options) grid.Children.Add(AppWindow.InGrid(NewOptionCard(p, o, group)));
                VoteBody.Children.Add(grid);
                VoteButton.Content = UiText.VoteButton;
                VoteButton.IsEnabled = VotePicked.Count > 0;
            }
            else if (item.Read != null)
            {
                // 3.6.6: a must-read news item, whole, and "Seen it"
                var r = item.Read;
                VoteStep.Text = (left > 1 ? SiteHome.StepLine(answeredThisRound, answeredThisRound + left) : "Before you play").ToUpperInvariant();
                VoteTitle.Text = UiText.ReadTitle;
                VoteNote.Text = UiText.ReadNote;
                var card = NewCard();
                var texts = new StackPanel();
                var body = NewText(SiteHome.NewsShort(r.Body), 14, "Normal", "Fg"); body.TextWrapping = TextWrapping.Wrap;
                texts.Children.Add(body);
                var meta = string.Join(" · ", new[] { r.Author, r.At }.Where(x => !string.IsNullOrEmpty(x)));
                if (meta.Length > 0) { var m = NewText(meta, 12, "Normal", "Muted"); m.Margin = new Thickness(0, 6, 0, 0); texts.Children.Add(m); }
                card.Child = texts;
                VoteBody.Children.Add(card);
                VoteButton.Content = UiText.ReadButton;
                VoteButton.IsEnabled = true;
            }
            else
            {
                var b = item.Ballot;
                VoteTitle.Text = b.Title;
                VoteNote.Text = UiText.BallotNote;
                VoteButton.Content = UiText.BallotOpen;
                VoteButton.IsEnabled = true;
            }
            Log.Line(item.Read != null ? "window: news to confirm before playing: " + item.Read.Id : "window: a vote to answer before playing: " + (item.Poll?.Question ?? item.Ballot?.Title));
            if (select && Mode != "asking") Tabs.SelectedItem = VoteTab;
        }

        Border NewOptionCard(PollInfo p, PollOptionInfo o, string group)
        {
            var card = NewCard();
            var g = new Grid();
            g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            var dontMind = o.Id == SiteHome.DontMind;
            ToggleButton pick = p.Multiple && !dontMind ? (ToggleButton)new CheckBox() : new RadioButton { GroupName = group };
            pick.Style = (Style)Window.FindResource("PickBox");   // 3.4.0: a drawn 16 px box, ✓ in CopperHi when picked (docs/21 §4)
            pick.VerticalAlignment = VerticalAlignment.Top; pick.Margin = new Thickness(0, 2, 10, 0);
            pick.IsChecked = VotePicked.Contains(o.Id);
            var id = o.Id;
            pick.Checked += (s, e) => OnPick(id, true);
            pick.Unchecked += (s, e) => OnPick(id, false);
            pick.Tag = id;
            optionCards[id] = card;   // 3.4.0: a picked option's card has a copper edge
            Grid.SetColumn(pick, 0); g.Children.Add(pick);
            var sp = new StackPanel(); Grid.SetColumn(sp, 1);
            var row = new DockPanel();
            if (!string.IsNullOrEmpty(o.ImageUrl))
            {
                // 3.4.0: 36 px before the words; pixel art stays crisp when the branding says pixel
                var img = new Image { Width = 36, Height = 36, Stretch = Stretch.UniformToFill, Margin = new Thickness(0, 0, 10, 0), VerticalAlignment = VerticalAlignment.Top };
                RenderOptions.SetBitmapScalingMode(img, J.Bool(Brand.ReadMarker(Env.AppHome), "pixel") ? BitmapScalingMode.NearestNeighbor : BitmapScalingMode.HighQuality);
                DockPanel.SetDock(img, Dock.Left);
                row.Children.Add(img);
                LoadPicture(img, o.ImageUrl);
            }
            var texts = new StackPanel();
            texts.Children.Add(NewText(o.Text, 14, "SemiBold", dontMind ? "Muted" : "Fg"));
            if (!string.IsNullOrEmpty(o.ModName)) { var m = NewText(o.ModName + ": " + (o.ModDescription ?? ""), 12, "Normal", "Muted"); m.Margin = new Thickness(0, 2, 0, 0); texts.Children.Add(m); }
            var links = new WrapPanel { Margin = new Thickness(0, 2, 0, 0) };
            void AddLink(string text, string url)
            {
                var tb = new TextBlock { Margin = new Thickness(0, 0, 12, 0), FontSize = 12 };
                var hl = new Hyperlink(); hl.Inlines.Add(text); hl.Click += (s, e) => OpenSite(url);
                tb.Inlines.Add(hl); links.Children.Add(tb);
            }
            if (!string.IsNullOrEmpty(o.Link)) AddLink("Find out more", o.Link);
            if (!string.IsNullOrEmpty(o.ModSlug)) AddLink("Mod page", "https://modrinth.com/mod/" + o.ModSlug);
            if (links.Children.Count > 0) texts.Children.Add(links);
            row.Children.Add(texts);
            sp.Children.Add(row);
            g.Children.Add(sp);
            card.Child = g;
            MarkPicked(card, VotePicked.Contains(id));
            // the whole card picks it, not only the round button
            card.Cursor = System.Windows.Input.Cursors.Hand;
            card.MouseLeftButtonUp += (s, e) => { if (e.OriginalSource is Hyperlink) return; pick.IsChecked = p.Multiple && !dontMind ? pick.IsChecked != true : true; };
            return card;
        }

        bool picking;
        void OnPick(string id, bool on)
        {
            if (picking || VoteShown?.Poll == null) return;
            var p = VoteShown.Poll;
            VotePicked = SiteHome.Pick(VotePicked, id, p.Multiple, on);
            // "I don't mind" and the others exclude each other with multiple choice: the boxes follow the list
            picking = true;
            try
            {
                foreach (var b in FindPicks(VoteBody)) b.IsChecked = VotePicked.Contains(b.Tag as string);
                foreach (var kv in optionCards) MarkPicked(kv.Value, VotePicked.Contains(kv.Key));
            }
            finally { picking = false; }
            VoteButton.IsEnabled = VotePicked.Count > 0 && !voteBusy;
            VoteError.Text = "";
        }

        readonly Dictionary<string, Border> optionCards = new Dictionary<string, Border>();

        /// <summary>A picked option (docs/21 §4): a 2 px Copper edge (two 1 px borders in the spec; one 2 px border here, the
        /// same pixels), the padding 1 px less so nothing moves.</summary>
        static void MarkPicked(Border card, bool on)
        {
            card.BorderBrush = Theme.Brush(on ? "Copper" : "Line");
            card.BorderThickness = new Thickness(on ? 2 : 1);
            card.Padding = on ? new Thickness(11, 9, 11, 9) : new Thickness(12, 10, 12, 10);
        }

        static IEnumerable<ToggleButton> FindPicks(DependencyObject root)
        {
            for (int i = 0; i < VisualTreeHelper.GetChildrenCount(root); i++)
            {
                var c = VisualTreeHelper.GetChild(root, i);
                if (c is ToggleButton t && t.Tag is string) yield return t;
                foreach (var x in FindPicks(c)) yield return x;
            }
        }

        /// <summary>A poll option's picture, fetched with this PC's sign-in (pictures are for members only).</summary>
        void LoadPicture(Image img, string url)
        {
            if (homeSim) return;
            var d = Window.Dispatcher;
            new Thread(() =>
            {
                string tmp = null;
                try
                {
                    tmp = System.IO.Path.GetTempFileName();
                    Http.Download(url, tmp, 20, tries: 1);
                    var bytes = File.ReadAllBytes(tmp);
                    d.BeginInvoke(new Action(() =>
                    {
                        try { var b = new BitmapImage(); b.BeginInit(); b.CacheOption = BitmapCacheOption.OnLoad; b.StreamSource = new MemoryStream(bytes); b.EndInit(); img.Source = b; } catch { }
                    }));
                }
                catch (Exception e) { Log.Line("window: a poll picture could not be fetched: " + e.Message); }
                finally { try { if (tmp != null) File.Delete(tmp); } catch { } }
            }) { IsBackground = true, Name = "poll picture" }.Start();
        }

        void OnVoteButton()
        {
            var item = VoteShown; if (item == null) return;
            if (voteResults) { NextVote(); return; }
            if (item.Read != null) { OnSeen(item); return; }
            if (item.Ballot != null)
            {
                if (!ballotOpened) { OpenSite(item.Ballot.Url ?? (Env.PortalUrl + "/pack?tab=vote")); ballotOpened = true; VoteButton.Content = UiText.BallotDone; return; }
                VoteNote.Text = UiText.BallotChecking;
                RefreshHome();
                return;
            }
            if (voteBusy || VotePicked.Count == 0) return;
            voteBusy = true;
            VoteButton.IsEnabled = false; VoteButton.Content = UiText.VoteSaving;
            var id = item.Poll.Id; var picked = VotePicked.ToList();
            var d = Window.Dispatcher;
            new Thread(() =>
            {
                PollInfo back = null; string err = null;
                try { back = SiteHome.Vote(id, picked); } catch (Exception e) { err = SiteHome.Why(e); }
                try
                {
                    d.BeginInvoke(new Action(() =>
                    {
                        voteBusy = false;
                        if (back == null) { VoteError.Text = err ?? "That didn't work. Try again."; VoteButton.Content = UiText.VoteButton; VoteButton.IsEnabled = VotePicked.Count > 0; return; }
                        Log.Line("window: voted in '" + item.Poll.Question + "'");
                        answered.Add(id); answeredThisRound++;
                        ShowResults(back);
                    }));
                }
                catch { }
            }) { IsBackground = true, Name = "vote" }.Start();
        }

        /// <summary>3.6.6: "Seen it": kept by the site, then the next thing to answer, or Play. An item the site no longer asks
        /// about (hidden, or no longer must-read) counts as seen.</summary>
        void OnSeen(VoteItem item)
        {
            if (voteBusy) return;
            voteBusy = true;
            VoteButton.IsEnabled = false; VoteButton.Content = UiText.VoteSaving;
            var id = item.Read.Id;
            var d = Window.Dispatcher;
            new Thread(() =>
            {
                string err = null;
                try { SiteHome.Seen(id); }
                catch (HttpError e) when (e.Status == 404) { }
                catch (Exception e) { err = SiteHome.Why(e); }
                try
                {
                    d.BeginInvoke(new Action(() =>
                    {
                        voteBusy = false;
                        if (err != null) { VoteError.Text = err; VoteButton.Content = UiText.ReadButton; VoteButton.IsEnabled = true; return; }
                        Log.Line("window: news " + id + " seen");
                        answered.Add(id); answeredThisRound++;
                        UpdateVoteBadge();
                        NextVote();
                    }));
                }
                catch { }
            }) { IsBackground = true, Name = "news seen" }.Start();
        }

        /// <summary>After voting: how it stands, then on to the next vote or to the Play tab.</summary>
        public void ShowResults(PollInfo p)
        {
            voteResults = true;
            VoteBody.Children.Clear();
            VoteNote.Text = UiText.VoteThanks;
            var mine = p.Mine ?? VotePicked;
            foreach (var c in p.Counts)
            {
                var row = new StackPanel { Margin = new Thickness(0, 0, 0, 8) };
                var line = new DockPanel();
                var n = NewText(string.Format("{0} · {1}%", c.Votes, c.Percent), 12.5, "Normal", "Muted"); DockPanel.SetDock(n, Dock.Right);
                line.Children.Add(n);
                line.Children.Add(NewText(c.Text + (mine.Contains(c.Id) ? "  ✓" : ""), 13.5, mine.Contains(c.Id) ? "SemiBold" : "Normal", c.Id == SiteHome.DontMind ? "Muted" : "Fg"));
                row.Children.Add(line);
                var bar = new Grid { Height = 8, Margin = new Thickness(0, 3, 0, 0) };
                bar.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(Math.Max(0, c.Percent), GridUnitType.Star) });
                bar.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(Math.Max(0, 100 - c.Percent), GridUnitType.Star) });
                var back = new Border { Background = NewBrush("Line"), CornerRadius = new CornerRadius(4) }; Grid.SetColumnSpan(back, 2); bar.Children.Add(back);
                var fill = new Border { Background = NewBrush(c.Id == SiteHome.DontMind ? "Dim" : "GreenHi"), CornerRadius = new CornerRadius(4) }; Grid.SetColumn(fill, 0); bar.Children.Add(fill);
                row.Children.Add(bar);
                VoteBody.Children.Add(row);
            }
            var total = NewText(string.Format("{0} {1} so far.", p.Voters, p.Voters == 1 ? "vote" : "votes"), 12, "Normal", "Muted"); total.Margin = new Thickness(0, 4, 0, 0);
            VoteBody.Children.Add(total);
            var more = PendingVotes.Count > 0;
            VoteButton.Content = more ? UiText.NextVote : playAfterVotes ? UiText.PlayNow : UiText.GoToPlay;
            if (!more && playAfterVotes) VoteNote.Text = UiText.VoteThanksPlaying;
            VoteButton.IsEnabled = true;
            if (!homeSim) { VoteNextTimer.Stop(); VoteNextTimer.Start(); }
        }

        void NextVote()
        {
            VoteNextTimer.Stop();
            var p = PendingVotes;
            if (p.Count > 0) { ShowVote(p[0], true); return; }
            FinishVotes();
        }

        /// <summary>Every vote answered: the Vote tab goes, Play opens, and the countdown rules decide as usual.</summary>
        void FinishVotes()
        {
            VoteNextTimer.Stop();
            VoteShown = null; voteResults = false; answeredThisRound = 0;
            var wasOn = Tabs.SelectedItem == VoteTab;
            VoteTab.Visibility = Visibility.Collapsed;
            if (wasOn || Tabs.SelectedItem == null) Tabs.SelectedItem = PlayTab;
            Log.Line("window: every vote answered: Play is open");
            if (Mode == "idle" || Mode == "ready")
            {
                PlayButton.Content = UiText.Play; PlayButton.IsEnabled = true; PlayHint.Visibility = Visibility.Collapsed;
                if (Mode == "ready" && runWaiting) OnReady();   // the game is ready: the countdown rules decide again (3.5.4: or Play was pressed: it starts)
                else if (Mode == "idle" && playAfterVotes) { playAfterVotes = false; Log.Line("window: every vote answered: Play"); StartRun(); }
            }
            ShowWakeHint();
        }

        // ---- for the window tests ----------------------------------------------------------------------------------------
        internal bool PlayOpen => PlayButton.IsEnabled;
        internal string PlayLabel => PlayButton.Content as string;
        internal bool OnVoteTab => Tabs.SelectedItem == VoteTab && VoteTab.Visibility == Visibility.Visible;
        internal string VoteQuestion => VoteTitle.Text;
        internal string VoteButtonLabel => VoteButton.Content as string;
        internal string ServerLineShown => ServerLineText.Text;
        internal bool StartShown => StartButton.Visibility == Visibility.Visible;
        internal void Tick() => GatePlay();
        internal void Next() => NextVote();
        internal bool PlaysAfterVotes => playAfterVotes;
        internal void SimSteps(int n) { for (int i = 1; i <= n; i++) { ShowRunLine("step", "Step " + i, UiText.LineFor(J.O("t", "step", "text", "Step " + i))); ShowRunLine("tick", "Done", UiText.LineFor(J.O("t", "tick", "text", "Done"))); } }

        // ---- screenshots ------------------------------------------------------------------------------------------------
        /// <summary>Screenshots: the Play tab and the Vote tab as they would be with this answer from the site.</summary>
        public void SimHome(HomeInfo h, string mode = null)
        {
            homeSim = true; playAfterVotes = false;
            if (mode == "ready") { Mode = "ready"; runWaiting = false; ClearPlayBody(); PlayTitle.Text = UiText.ReadyToPlayTitle; PlayStatus.Text = UiText.ReadyToPlayStatus; PlayButton.Content = UiText.Play; PlayButton.IsEnabled = true; PlayHint.Visibility = Visibility.Collapsed; }
            if (mode == "idle") { ShowIdle(); PlayHint.Visibility = Visibility.Collapsed; }
            answered.Clear(); answeredThisRound = 0; VoteShown = null;
            if (h.Votes.Count == 0) { VoteTab.Visibility = Visibility.Collapsed; Tabs.SelectedItem = PlayTab; }
            ApplyHome(h);
        }
        public void SimPick(params string[] ids) { foreach (var id in ids) OnPick(id, true); }
        public void SimVoted(PollInfo p) { if (VoteShown != null) { answered.Add(VoteShown.Id); answeredThisRound++; } ShowResults(p); }
        public void SimDone() { playAfterVotes = false; homeSim = false; answered.Clear(); SiteNow = null; VoteTab.Visibility = Visibility.Collapsed; Tabs.SelectedItem = PlayTab; }
    }
}
