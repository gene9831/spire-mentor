// TreasureRoomRelicSynchronizer.AwardRelics and RelicPickingResult.GenerateRelicFight.
// Item indices stay in the order the chest presented them.
pub(crate) fn awards<R>(
    count: usize,
    votes: &[Option<usize>],
    rng: &mut R,
    mut next_move: impl FnMut(&mut R) -> u8,
    mut shuffle_unclaimed: impl FnMut(&mut R, &mut [usize]),
) -> Vec<Option<usize>> {
    let mut winners = vec![None; votes.len()];
    let mut unclaimed = Vec::new();
    for item in 0..count {
        let mut participants: Vec<usize> = votes
            .iter()
            .enumerate()
            .filter(|(_, vote)| **vote == Some(item))
            .map(|(seat, _)| seat)
            .collect();
        if participants.is_empty() {
            unclaimed.push(item);
            continue;
        }
        while participants.len() > 1 {
            let thrown: Vec<_> = participants
                .iter()
                .map(|&seat| (seat, next_move(rng)))
                .collect();
            let mut kinds = Vec::new();
            for &(_, gesture) in &thrown {
                if !kinds.contains(&gesture) {
                    kinds.push(gesture);
                }
            }
            if let [a, b] = kinds.as_slice() {
                let loser = if (a + 1) % 3 == *b { *a } else { *b };
                participants = thrown
                    .into_iter()
                    .filter(|&(_, m)| m != loser)
                    .map(|(seat, _)| seat)
                    .collect();
            }
        }
        winners[participants[0]] = Some(item);
    }
    shuffle_unclaimed(rng, &mut unclaimed);
    let mut remaining = unclaimed.into_iter();
    for (award, vote) in winners.iter_mut().zip(votes) {
        if award.is_none() && vote.is_some() {
            *award = remaining.next();
        }
    }
    winners
}
#[cfg(test)]
mod tests {
    use super::awards;
    #[test]
    fn a_three_way_draw_replays_and_losers_receive_unclaimed_relics_in_seat_order() {
        let moves = [0, 1, 2, 1, 0, 1, 0, 2];
        let mut stream = moves.into_iter();
        let got = awards(
            4,
            &[Some(0), Some(0), Some(0), None],
            &mut stream,
            |rng| rng.next().expect("too many RNG reads"),
            |_, items| items.reverse(),
        );
        // Seat 1 loses the second round (0 loses to 1), seat 2 loses
        // the third round (2 loses to 0). The fourth player skipped.
        assert_eq!(got, [Some(0), Some(3), Some(2), None]);
        assert_eq!(stream.next(), None);
    }
    #[test]
    fn each_uncontested_vote_awards_only_its_selected_relic() {
        assert_eq!(
            awards(
                3,
                &[Some(2), None, Some(0)],
                &mut (),
                |_| panic!("no fight"),
                |_, _| {}
            ),
            [Some(2), None, Some(0)]
        );
        assert_eq!(
            awards(1, &[None, None], &mut (), |_| panic!("no fight"), |_, _| {}),
            [None, None]
        );
    }
}
